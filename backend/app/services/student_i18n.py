"""Brazilian Portuguese for the messages the API sends to students (student-portal-polish S5).

The services keep writing neutral Spanish; the student router boundary translates on request. ``CATALOG`` maps the
exact Spanish message (or a template with ``{named}`` fields) to its Portuguese text. A template becomes a regular
expression whose fields capture the data values (plantilla names, group codes, years), which are copied untouched;
only the fields in ``NESTED`` hold prose and are translated again. Unknown text is returned as it came.
"""
from __future__ import annotations

import re
from typing import Any, Optional

from fastapi import HTTPException, Request

from app import database
from app.services import (
    chat_service, support_copy,
    intensive_courses, intensive_payments, intensive_progress, intensive_tickets, migration_documents,
    migration_rules, migration_submissions, notification_copy, payment_concepts, reenrollment,
    reenrollment_change_rules, reenrollment_changes, reenrollment_payments, reenrollment_plans, reenrollment_situation,
    reenrollment_status, student_accounts, student_schedule,
)
from app.services.reenrollment_clashes import WEEKDAYS_ES

SPANISH, PORTUGUESE = "es", "pt-BR"
STUDENT_PREFIX = "/api/student-portal"
_STUDENT_ROUTES = (STUDENT_PREFIX, "/api/public/support")  # the pages a student reads, with or without a session
NESTED = frozenset({"reason", "plan"})  # fields that hold a message themselves
LISTED = frozenset({"missing"})  # fields that hold several, joined

_WEEKDAYS_PT = {
    "monday": "na segunda-feira", "tuesday": "na terça-feira", "wednesday": "na quarta-feira",
    "thursday": "na quinta-feira", "friday": "na sexta-feira", "saturday": "no sábado", "sunday": "no domingo",
}
_LIMIT_RULE_PT = "Em um curso de inverno ou verão você pode cursar uma disciplina troncal ou até duas complementares."
# Reasons of an automatic rejection, by code.
_MIGRATION_REASONS_PT = {
    "ilegible": "Não é possível ler o documento.",
    "borroso": "A imagem está desfocada.",
    "deteriorado": "O documento está deteriorado.",
    "falta_tipo": "Não conseguimos reconhecer o tipo de documento.",
    "falta_nombre": "Não conseguimos ler o nome do titular.",
    "falta_vencimiento": "Não conseguimos ler a data de vencimento.",
    "falta_fechas": "Não conseguimos ler a data de emissão nem a de vencimento.",
    "tipo_incierto": "Não temos certeza do tipo de documento.",
    "nombre_incierto": "Não temos certeza do nome do titular.",
    "vencimiento_incierto": "Não temos certeza da data de vencimento.",
    "emision_incierta": "Não temos certeza da data de emissão.",
    "fecha_emision_futura": "A data de emissão é posterior a hoje.",
    "nombre_dudoso": "O nome do documento não coincide totalmente com o seu.",
    "tipo_distinto": "O documento não é do tipo que você escolheu.",
    "vencido": "O documento está vencido.",
    "otra_persona": "O documento está em nome de outra pessoa.",
}
_CLASH_ES = "Choque de horario: {a} ({ga}) y {b} ({gb}) el {day} de {start} a {end}"
_CLASH_PT = "Conflito de horário: {a} ({ga}) e {b} ({gb}) {day} das {start} às {end}"

_PAIRS: list[tuple[str, str]] = [
    # accounts and session
    (student_accounts.LOGIN_FAILED, "Documento ou senha incorretos"),
    (student_accounts.ACCOUNT_DISABLED, "Sua conta está desativada. Procure o Registro para reativá-la."),
    (student_accounts.INVALID_SESSION, "Sessão inválida ou expirada"),
    (student_accounts.MUST_CHANGE_PASSWORD, "Você deve alterar sua senha antes de continuar"),
    ("Debe cambiar su contraseña antes de continuar", "Você deve alterar sua senha antes de continuar"),
    ("Token inválido o expirado", "Token inválido ou expirado"),  # auth_service.decode_token, shared with staff
    ("Not authenticated", "Não autenticado"),  # the bearer scheme when no token comes
    (student_accounts.WRONG_CURRENT_PASSWORD, "Senha atual incorreta"),
    (student_accounts.SAME_PASSWORD, "A nova senha deve ser diferente da atual"),
    (student_accounts.PERSONAL_PASSWORD, "Sua senha não pode conter sua data de nascimento nem o número do seu documento"),
    # re-enrollment
    (reenrollment.NO_PAYMENT_CONTROL,
     "O Registro ainda não carregou o controle de pagamentos. Tente novamente mais tarde."),
    (reenrollment.NOT_AL_DIA, "Para reenviar sua solicitação, você precisa estar em dia no portal de pagamentos: {reason}"),
    (reenrollment.NO_MIGRATION, "Para reenviar sua solicitação, você precisa ter um documento migratório aprovado."),
    (reenrollment.NOT_OPEN, "A rematrícula não está aberta"),
    (reenrollment.ALREADY_DONE, "Sua rematrícula já foi concluída"),
    (reenrollment.NO_HISTORY, "Não encontramos seu histórico; procure o Registro"),
    (reenrollment.GROUP_NOT_YOURS, "A turma escolhida não corresponde ao seu semestre"),
    (reenrollment.ALREADY_SENDING, "Sua solicitação já está sendo registrada; recarregue a página"),
    (reenrollment.CANCEL_REFUSED,
     "Você só pode cancelar sua escolha antes de pagá-la e enquanto a rematrícula estiver aberta"),
    (reenrollment.NO_REQUEST_YET, "Você ainda não enviou sua solicitação de rematrícula"),
    (reenrollment.GROUP_FULL, "A turma {code} não tem mais vagas"),
    (reenrollment.GROUP_NOT_READY, "A turma {code} ainda não está habilitada para a rematrícula"),
    (reenrollment.REQUEST_LOCKED,
     "Sua solicitação está em revisão pelo Registro: você não pode alterar a turma nem as disciplinas. "
     "Se precisar alterá-la, procure o Registro."),
    (reenrollment.SUBJECT_NOT_OFFERED, "A disciplina {code} não está entre as que você pode escolher"),
    (reenrollment.CHOICE_EMPTY, "Escolha pelo menos uma disciplina regular ou a refazer"),
    (reenrollment.TOO_MANY_SUBJECTS,
     "Você pode registrar no máximo 10 disciplinas por rematrícula. Remova {n} para continuar."),
    (reenrollment.RECEIPT_NOT_READY,
     "Você poderá baixar seu comprovante quando o Registro realizar sua rematrícula."),
    (reenrollment_plans.DUE_SEMESTER, "Parcela 1 do plano {plan}"),
    (reenrollment_plans.DUE_REPROBADAS, "Parcela 1 de disciplinas reprovadas"),
    (reenrollment_plans.REVIEW_REASON, "Diferenciado: {counted} de {total} disciplinas do semestre ({percent}%)"),
    # changes after a completed re-enrollment
    (reenrollment_change_rules.NOT_COMPLETED, "Só é possível pedir mudanças em uma rematrícula concluída"),
    (reenrollment_change_rules.PENDING_EXISTS, "Já existe uma mudança pendente para esta rematrícula"),
    (reenrollment_change_rules.BAD_REASON, "O motivo deve ter entre 5 e 500 caracteres"),
    (reenrollment_change_rules.NO_GROUP_DATE,
     "A mudança de turma não está habilitada no portal: procure o Registro"),
    (reenrollment_change_rules.NO_WITHDRAWAL_DATE,
     "A desistência de disciplinas não está habilitada no portal: procure o Registro"),
    (reenrollment_change_rules.GROUP_DATE_PASSED,
     "O prazo para pedir a mudança de turma terminou em {until}: procure o Registro"),
    (reenrollment_change_rules.WITHDRAWAL_DATE_PASSED,
     "O prazo para pedir a desistência de disciplinas terminou em {until}: procure o Registro"),
    (reenrollment_change_rules.BLOCKED_NOT_COMPLETED,
     "Você poderá pedir uma mudança quando o Registro concluir sua rematrícula."),
    (reenrollment_change_rules.BLOCKED_PENDING,
     "Você já tem uma mudança pendente: aguarde o Registro resolvê-la ou cancele-a."),
    (reenrollment_change_rules.BLOCKED_NO_DATES, "As mudanças não estão habilitadas no portal: procure o Registro."),
    (reenrollment_change_rules.BLOCKED_PASSED, "O prazo para pedir mudanças terminou: procure o Registro."),
    (reenrollment_changes.NOT_FOUND, "Mudança não encontrada"),
    (reenrollment_changes.ALREADY_RESOLVED, "A mudança já foi resolvida"),
    (reenrollment_changes.TARGET_REQUIRED, "Indique a turma para a qual quer mudar"),
    (reenrollment_changes.ITEM_NOT_FOUND, "Essa disciplina não está mais na solicitação"),
    (reenrollment_changes.SUBJECTS_REQUIRED, "Escolha pelo menos uma disciplina para desistir"),
    (reenrollment_changes.SUBJECT_NOT_IN_REQUEST, "A disciplina {code} não está na solicitação"),
    (reenrollment_changes.ALL_WITHDRAWN,
     "Você não pode desistir de todas as disciplinas: isso é anular a rematrícula. Procure o Registro."),
    (reenrollment.GROUP_NOT_FOUND, "Turma não encontrada"),
    (reenrollment.GROUP_UNCHANGED, "A solicitação já está nessa turma"),
    (reenrollment.GROUP_WRONG_SEMESTER, "A turma deve ser do semestre da solicitação"),
    (reenrollment.GROUP_NOT_ENABLED, "A turma não está habilitada para a rematrícula"),
    ("El grupo de {code} debe ser del semestre {semester}", "A turma de {code} deve ser do semestre {semester}"),
    # choose, pay, send
    (reenrollment.NO_DOCUMENT, "Para escolher sua turma, primeiro envie seu documento de identidade"),
    (reenrollment.PAID_NO_CHANGES, "Já registramos seu pagamento: você não pode alterar nem cancelar sua escolha"),
    (reenrollment.PAID_NO_CANCEL, "Já registramos um pagamento seu: somente o Registro pode anular sua escolha"),
    # scholarships and plans, one Portuguese name each (the same as the portal and the receipt)
    (payment_concepts.LABELS["sin_beca"], "Sem bolsa"),
    (payment_concepts.LABELS["beca_desafio"], "Bolsa Desafio"),
    (payment_concepts.LABELS["beca_fundador"], "Bolsa Fundador"),
    (reenrollment_situation.ONE_OVERDUE, "1 parcela vencida de {plantilla} ({term})"),
    (reenrollment_situation.MANY_OVERDUE, "{count} parcelas vencidas de {plantilla} ({term})"),
    (reenrollment.OBSERVATION_LABELS["cambio_materias"], "Mudança de disciplinas"),
    *((es if not unlocked else f"{es} {reenrollment_status.CHANGE_UNLOCKED_MESSAGE}",
       pt if not unlocked else f"{pt} O Registro liberou a mudança: você já pode mudar suas disciplinas.")
      for unlocked in (False, True)
      for es, pt in (
          (reenrollment_status.PLAN_IN_REVIEW_MESSAGE,
           "O Registro está analisando sua situação de pagamentos com o Financeiro. Não pague ainda; "
           "avisaremos você."),
          (reenrollment_status.TERM_IN_REVIEW_MESSAGE,
           "Seu prazo para pagar terminou. O Registro está analisando seu caso e sua vaga continua reservada. Não "
           "pague ainda; avisaremos você."),
          (reenrollment_status.PAYMENT_IN_REVIEW_MESSAGE,
           "Recebemos seu pagamento e o Registro está analisando. Não pague ainda; avisaremos você."))),
    (reenrollment_status.DOCUMENT_LAPSED_MESSAGE,
     "A aprovação do seu documento venceu. Envie seu documento novamente. Seu pagamento está seguro e sua vaga "
     "continua reservada; não pague mais nada por enquanto."),
    (reenrollment_status.DOCUMENT_LAPSED_IN_REVIEW_MESSAGE,
     "A aprovação do seu documento venceu e estamos analisando o novo. Seu pagamento está seguro e sua vaga continua "
     "reservada; não pague mais nada por enquanto."),
    (database.BUSY, "O serviço está ocupado; tente novamente em alguns segundos."),
    (reenrollment_status.DOCUMENT_IN_REVIEW_MESSAGE,
     "Não pague ainda: o Registro está analisando seu documento. Avisaremos você."),
    (reenrollment_status.FINANCES_IN_REVIEW_MESSAGE,
     "O Registro está analisando sua situação de pagamentos com o Financeiro. Avisaremos você."),
    # additional charges
    (payment_concepts.LABELS["carnet_universitario"], "Carteirinha universitária"),
    (payment_concepts.LABELS["rotacion"], "Rodízio"),
    (reenrollment.OBSERVATION_LABELS["documentos_migracion"], "Documento de identidade"),
    (reenrollment.OBSERVATION_LABELS["pago_pendiente"], "Pagamento pendente"),
    (reenrollment.OBSERVATION_LABELS["otro"], "Outro"),
    # payment reasons
    (reenrollment_payments.NO_PERIOD, "Configure o período de pagamento da janela antes de concluir rematrículas"),
    (reenrollment_payments.NO_IMPORT, "Importe o relatório do portal de pagamentos antes de concluir rematrículas"),
    (reenrollment_payments.NO_QUOTAS, "Sem parcelas do período {year}/{period} no relatório de pagamentos"),
    (reenrollment_payments.FIRST_UNPAID, "Parcela 1 de {plantilla} não paga"),
    (reenrollment_payments.OVERDUE, "{count} parcela(s) vencida(s) em {plantilla} ({year}/{number})"),
    # migration documents
    (migration_documents.SUBMISSION_PENDING,
     "Documento migratório pendente: envie seu documento migratório e aguarde a aprovação do Registro"),
    (migration_submissions.NOT_FOREIGN,
     "Somente estudantes estrangeiros apresentam documentos migratórios; envie sua cédula de identidade"),
    (migration_submissions.BAD_ALTERNATIVE,
     "Escolha uma das alternativas: visto fronteiriço, documento MERCOSUL ou comprovante de trâmite"),
    (migration_submissions.BAD_FILE, "O arquivo deve ser um PDF ou uma foto JPG, PNG ou WebP válida"),
    (migration_submissions.EMPTY_FILE, "O arquivo está vazio"),
    (migration_submissions.TOO_LARGE, "O arquivo excede o tamanho máximo de 10 MB"),
    (migration_submissions.PENDING_EXISTS, "Você já tem um documento em análise"),
    (migration_submissions.NOT_FOUND, "Documento não encontrado"),
    (migration_submissions.CONSENT_REQUIRED,
     "Para enviar seu documento, você precisa aceitar o uso dos seus dados; recarregue a página e tente novamente"),
    (migration_submissions.UPLOAD_LIMIT, "Você atingiu o máximo de {limit} envios em 24 horas. Tente novamente mais tarde."),
    *((message, _MIGRATION_REASONS_PT[code]) for code, (_label, message) in migration_rules.REASONS.items()),
    (migration_submissions.ALTERNATIVE_LABELS["visto_fronterizo"], "Cartão de vizinho fronteiriço (visto fronteiriço)"),
    (migration_submissions.ALTERNATIVE_LABELS["documento_mercosur"], "Residência MERCOSUL (documento MERCOSUL)"),
    (migration_submissions.ALTERNATIVE_LABELS["constancia_tramite"],
     "Folha de entrada do trâmite (comprovante de início do trâmite do visto fronteiriço ou da residência MERCOSUL)"),
    # cédula de identidad
    (migration_submissions.ALTERNATIVE_LABELS["cedula_identidad"], "Cédula de identidade"),
    (migration_submissions.NOT_NATIONAL,
     "A cédula de identidade é somente para estudantes nacionais; envie seu documento migratório"),
    (migration_submissions.BACK_REQUIRED, "Falta o verso da sua cédula de identidade; envie a frente e o verso"),
    (migration_submissions.DOCUMENT_BACK_REQUIRED, "Falta o verso do seu documento; envie a frente e o verso"),
    (migration_submissions.BACK_NOT_ALLOWED, "Este documento é enviado em um único arquivo"),
    (migration_submissions.FRONT_ERROR, "Frente: {reason}"),
    (migration_submissions.BACK_ERROR, "Verso: {reason}"),
    # schedule
    (student_schedule.NO_REQUEST, "Você ainda não enviou sua solicitação de rematrícula."),
    (student_schedule.NOT_DONE, "Seu horário aparece quando o Registro concluir sua rematrícula."),
    (student_schedule.NOT_PUBLISHED, "O horário de {term_code} ainda não foi publicado."),
    # intensive courses
    (intensive_courses.NOT_FOUND, "Curso intensivo não encontrado"),
    (intensive_courses.NOT_OPEN, "A inscrição no curso intensivo não está aberta"),
    (intensive_courses.CLOSED, "O curso intensivo está encerrado"),
    (intensive_courses.NOT_ELIGIBLE, "{code} não está entre as suas disciplinas a refazer ou pendentes"),
    (intensive_courses.PAYMENT_SETTLED,
     "O Registro está analisando ou já resolveu seu pagamento deste curso. Consulte o Registro para se inscrever."),
    (intensive_courses.ALREADY_ENROLLED, "Você já enviou uma solicitação para este curso."),
    (intensive_courses.DOCUMENT_REQUIRED,
     "Envie seu documento de identidade antes de solicitar um curso intensivo"),
    (intensive_courses.ALREADY_PAID, "Já registramos seu pagamento: somente o Registro pode anular esta inscrição"),
    (intensive_courses.UNCLASSIFIED_ENROLL,
     "A disciplina {code} ainda não está classificada como troncal ou complementar; você poderá se inscrever "
     "quando o Registro a classificar"),
    (intensive_courses.LIMIT_TRONCAL_HELD,
     _LIMIT_RULE_PT + " Você já está inscrito na troncal {held} em {term}: não pode adicionar outra disciplina."),
    (intensive_courses.LIMIT_COMPLEMENTARIA_HELD,
     _LIMIT_RULE_PT + " Você já está inscrito na complementar {held} em {term}: uma troncal não se combina com "
                      "complementares."),
    (intensive_courses.LIMIT_COMPLEMENTARIAS_HELD,
     _LIMIT_RULE_PT + " Você já está inscrito nas complementares {held} em {term}: uma troncal não se combina com "
                      "complementares."),
    (intensive_courses.LIMIT_COMPLEMENTARIAS_FULL,
     _LIMIT_RULE_PT + " Você já está inscrito nas complementares {held} em {term}: o máximo é duas."),
    (intensive_courses.NOT_ENROLLED, "Você não está inscrito neste curso intensivo"),
    (intensive_courses.CANCELLED, "O curso intensivo foi cancelado"),
    (intensive_courses.CANCEL_REASON, "O curso não foi aberto por falta de inscritos"),
    (intensive_courses.DECIDED_REASON, "O Registro decidiu não abrir o curso"),
    (intensive_tickets.OBSERVATION_LABELS["documentos"], "Documentos do estudante"),
    (intensive_tickets.OBSERVATION_LABELS["curso_cancelado"], "Cancelamento do curso"),
    (intensive_payments.PAID, "Pagamento registrado"),
    (intensive_payments.FREE, "Sem custo"),
    (intensive_payments.NO_CONTROL, "Sem controle de pagamentos"),
    (intensive_payments.DUE, "Falta pagar {amount} Bs até {date}"),
    (intensive_payments.WAIT_DOCUMENT, "Pague quando seu documento for aprovado"),
    (intensive_payments.PAID_LAPSED, "Seu pagamento está seguro: envie seu documento novamente"),
    (intensive_payments.PAID_LAPSED_IN_REVIEW, "Seu pagamento está seguro: estamos analisando seu documento"),
    (intensive_payments.LATE, "Seu pagamento chegou fora do prazo; o Registro vai analisá-lo"),
    (intensive_progress.DEADLINE_MESSAGE, "Não registramos o pagamento até {date}"),
    ("Notificación no encontrada", "Notificação não encontrada"),
    # push notifications and their history
    *notification_copy.STUDENT_PAIRS,
    # support tickets
    (support_copy.NOT_FOUND, "Consulta não encontrada"),
    (support_copy.CLOSED, "Foi encerrada há mais de 30 dias e não pode mais ser reaberta. Abra uma nova."),
    (support_copy.STUDENT_LIMIT,
     "Você já tem {limit} consultas sem resolver. Espere alguma ser resolvida para abrir ou reabrir outra."),
    (support_copy.DOCUMENT_LIMIT,
     "Já há {limit} consultas recentes com este documento. Use seu código de acompanhamento para continuar ou vá ao "
     "Registro."),
    (support_copy.PUBLIC_FULL, "Há consultas demais em espera. Tente mais tarde ou vá ao Registro."),
    (support_copy.WAIT_FOR_ANSWER, "Você já enviou {limit} mensagens. Aguarde a resposta ou vá ao Registro."),
    (support_copy.SUBJECT_REQUIRED, "Escreva um assunto de até {limit} caracteres"),
    (support_copy.UNKNOWN_CATEGORY, "Escolha uma categoria disponível"),
    (support_copy.WRONG_CODE, "Não encontramos uma consulta com esse código."),
    (support_copy.INVALID_DOCUMENT, "Escreva o número do seu documento (até {limit} caracteres)"),
    (support_copy.INVALID_NAME, "Escreva seu nome (até {limit} caracteres)"),
    (support_copy.INVALID_CONTACT, "O dado de contato não pode passar de {limit} caracteres"),
    (support_copy.INVALID_BODY, "Escreva o que está acontecendo (até {limit} caracteres)"),
    (support_copy.INVALID_FORM, "Confira os dados que você escreveu"),
    (support_copy.TOO_LARGE, "O envio é grande demais"),
    (support_copy.AUTO_CLOSED,
     "Encerramos esta consulta porque se passaram 7 dias sem sua resposta. Se ainda precisar de ajuda, escreva em até "
     "30 dias para reabri-la."),
    (chat_service.MESSAGE_TOO_LONG, "A mensagem não pode passar de {limit} caracteres"),
    (chat_service.TOO_MANY_FILES, "São permitidos no máximo {limit} arquivos por mensagem"),
    (chat_service.EMPTY_MESSAGE, "Escreva uma mensagem ou anexe um arquivo"),
    (chat_service.FILE_TOO_LARGE, "O arquivo passa do máximo de {limit} MB"),
    (chat_service.FILES_TOO_LARGE, "Os arquivos de uma mensagem não podem passar de {limit} MB no total"),
    (chat_service.INVALID_FILE, "São permitidos apenas arquivos PDF, JPEG, PNG ou WEBP válidos"),
    (chat_service.FILE_NOT_FOUND, "Arquivo não encontrado"),
    # schedule clash (one entry per weekday, so the Portuguese article agrees)
    *((_CLASH_ES.replace("{day}", WEEKDAYS_ES[day]), _CLASH_PT.replace("{day}", pt))
      for day, pt in _WEEKDAYS_PT.items()),
]

CATALOG: dict[str, str] = dict(_PAIRS)
_FIELD = re.compile(r"\{(\w+)\}")


def _compile(template: str) -> re.Pattern[str]:
    parts, last = [], 0
    for match in _FIELD.finditer(template):
        parts.append(re.escape(template[last:match.start()]))
        parts.append(f"(?P<{match.group(1)}>.+?)")
        last = match.end()
    parts.append(re.escape(template[last:]))
    return re.compile("".join(parts), re.DOTALL)


_EXACT = {es: pt for es, pt in CATALOG.items() if not _FIELD.search(es)}
_TEMPLATES = [(_compile(es), pt) for es, pt in CATALOG.items() if _FIELD.search(es)]


def language_from(request: Any) -> str:
    """``pt-BR`` when the first language of ``Accept-Language`` is Portuguese; anything else is Spanish."""
    header = (request.headers.get("accept-language") or "").strip()
    first = header.split(",")[0].split(";")[0].strip().lower()
    return PORTUGUESE if first == "pt" or first.startswith("pt-") else SPANISH


def _field(name: str, value: str, language: str) -> str:
    if name in LISTED:
        return notification_copy.MISSING_SEPARATOR.join(
            translate(item, language) for item in value.split(notification_copy.MISSING_SEPARATOR))
    return translate(value, language) if name in NESTED else value


def translate(message: str, language: str) -> str:
    """The Portuguese text of a known message; the original for Spanish and for anything unknown."""
    if language != PORTUGUESE:
        return message
    if message in _EXACT:
        return _EXACT[message]
    for pattern, portuguese in _TEMPLATES:
        found = pattern.fullmatch(message)
        if found is None:
            continue
        values = {name: _field(name, value, language) for name, value in found.groupdict().items()}
        return portuguese.format(**values)
    if "\n" in message:  # several messages, one per line
        return "\n".join(translate(line, language) for line in message.split("\n"))
    return message


# Prose fields of the student payloads; every other value is stored data and is never touched.
_PROSE_KEYS = frozenset({
    "reasons", "observation_label", "alternative_label", "label", "status_message", "review_reason", "cancel_reason",
    "limit_reason", "rejection_reason", "financial_message", "seat_released",
    "annulled_notice", "blocked_reason", "clashes",
})


def localize(payload: Any, language: str) -> Any:
    """Translate the prose fields of a student payload (a new structure); Spanish returns the payload itself."""
    if language != PORTUGUESE:
        return payload
    return _walk(payload, None)


def _walk(value: Any, key: Optional[str]) -> Any:
    if isinstance(value, dict):
        # A schedule status carries its text under ``message`` next to its ``code``; an intensive ticket observation
        # next to its ``reason`` (staff text passes through, only the known cancellation message is translated).
        return {k: _walk(v, "status_message" if k == "message" and ("code" in value or "reason" in value) else k)
                for k, v in value.items()}
    if isinstance(value, list):
        return [_walk(item, key) for item in value]
    if isinstance(value, str) and key in _PROSE_KEYS:
        return translate(value, PORTUGUESE)
    return value


def localized_error(request: Request, exc: HTTPException) -> HTTPException:
    """The error of a student route in the request's language; other routes and non-text details are kept."""
    if (not request.url.path.startswith(_STUDENT_ROUTES) or not isinstance(exc.detail, str)
            or language_from(request) != PORTUGUESE):
        return exc
    return HTTPException(status_code=exc.status_code, detail=translate(exc.detail, PORTUGUESE), headers=exc.headers)
