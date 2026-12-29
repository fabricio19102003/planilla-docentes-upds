"""Copy of the portal notifications (push-notifications S8).

Teacher copy is Spanish like the portal. Student copy is neutral «tú» Spanish, stored as written here and translated to
Portuguese at read time by ``student_i18n`` (``STUDENT_PAIRS`` feeds its catalog), so a template and its Portuguese text
share the same ``{named}`` fields.
"""
from __future__ import annotations

from datetime import date
from decimal import Decimal

MESSAGE_PREVIEW = 140

# ── Teacher ──────────────────────────────────────────────────────────────────

TEACHER_BILLING_URL = "/portal/planilla"
TEACHER_CONTRACT_URL = "/portal"
TEACHER_CHAT_URL = "/portal/chat"

CHAT_TITLE = "Nuevo mensaje de Registro"
CHAT_ATTACHMENT = "Registro te envió un archivo adjunto."
CONTRACT_TITLE = "Se emitió tu contrato"
CONTRACT_MESSAGE = "Se emitió la versión {version} de tu contrato del período {period}. Consulta con Administración."


def money(amount: Decimal | float | int) -> str:
    return f"Bs {Decimal(str(amount)):,.2f}"


def billing_title(month_name: str, year: int, practice: bool) -> str:
    return f"Facturación de prácticas {month_name} {year} publicada" if practice else f"Facturación {month_name} {year} publicada"


def billing_message(month_name: str, year: int, amount: Decimal | float | int, practice: bool) -> str:
    what = "por prácticas " if practice else ""
    return (f"El monto a facturar {what}para {month_name} {year} ya está disponible: {money(amount)}. "
            f"Revisa tu portal para ver el detalle.")


def contract_message(version: int, period: str) -> str:
    return CONTRACT_MESSAGE.format(version=version, period=period)


def chat_preview(body: str) -> str:
    """The first words of a staff reply; a reply with files only says so."""
    text = " ".join((body or "").split())
    if not text:
        return CHAT_ATTACHMENT
    return text if len(text) <= MESSAGE_PREVIEW else text[:MESSAGE_PREVIEW - 1] + "…"


# ── Student ──────────────────────────────────────────────────────────────────

STUDENT_REENROLLMENT_URL = "/estudiante/rematricula"
STUDENT_INTENSIVE_URL = "/estudiante/intensivos"
STUDENT_EXAMS_URL = "/estudiante/examenes"
STUDENT_SUPPORT_URL = "/estudiante/ayuda?ticket={ticket_id}"

SUPPORT_ANSWERED_TITLE = "Respondimos tu consulta"
SUPPORT_ANSWERED = "Registro respondió tu consulta «{subject}». Ábrela en Ayuda para leer la respuesta."
SUPPORT_CLOSED_TITLE = "Tu consulta fue resuelta"
SUPPORT_CLOSED = "La consulta «{subject}» quedó resuelta. Puedes reabrirla respondiendo durante 30 días."

REENROLLMENT_OBSERVED_TITLE = "Tu rematrícula tiene una observación"
REENROLLMENT_OBSERVED = "Registro observó tu solicitud de rematrícula de {term_code}. Motivo: {reason}"
REENROLLMENT_COMPLETED_TITLE = "Tu rematrícula fue realizada"
REENROLLMENT_COMPLETED = "Registro realizó tu rematrícula de {term_code}. Ya puedes descargar tu comprobante."
CHOICE_SAVED_TITLE = "Guardamos tu elección"
CHOICE_SAVED = "Tu lugar en el grupo {code} queda reservado. Completa tu primer pago hasta el {ends_on}."
CHOICE_SAVED_PAUSED = ("Tu lugar en el grupo {code} queda reservado. El plazo para pagar corre cuando Registro "
                       "termine su revisión.")
CHOICE_SAVED_PAID = ("Tu lugar en el grupo {code} queda reservado y tu pago ya está registrado. Tu solicitud se envía "
                     "a Registro cuando tu documento esté aprobado.")
PLAN_REVIEW_TITLE = "Tu plan de pago está en revisión"
PLAN_REVIEW = ("Registro está revisando con Finanzas tu plan de pago de {term_code}. No pagues todavía; "
               "te avisaremos.")
PAYMENT_REVIEW_TITLE = "Estamos revisando tu pago"
PAYMENT_REVIEW = ("Recibimos tu pago de la rematrícula de {term_code} y Registro lo está revisando. No pagues todavía; "
                  "te avisaremos.")
PLAN_READY_TITLE = "Tu plan de pago ya está listo"
PLAN_READY = "Ya puedes pagar tu rematrícula de {term_code}: tienes hasta el {ends_on}."
# Only a foreign student's document review stops the term of a plan that is ready: they pay after it.
PLAN_READY_PAUSED = ("Tu plan de pago de {term_code} ya está listo. No pagues todavía: el plazo para pagar corre cuando "
                     "Registro apruebe tu documento.")
REQUEST_SENT_TITLE = "Validamos tu pago"
REQUEST_SENT = "Validamos tu pago y enviamos tu solicitud de rematrícula de {term_code} a Registro."
SEAT_RELEASED_TITLE = "Se liberó tu lugar"
SEAT_RELEASED = ("Se liberó tu lugar en el grupo {code} porque no registramos tu pago hasta el {ends_on}. Puedes "
                 "volver a elegir mientras la rematrícula esté abierta.")
SEAT_RELEASED_MISSING = ("Se liberó tu lugar en el grupo {code} porque no registramos tu pago hasta el {ends_on}. "
                         "Faltaba: {missing}. Puedes volver a elegir mientras la rematrícula esté abierta.")
SEAT_RELEASED_CLOSED = ("Se liberó tu lugar en el grupo {code} porque no registramos tu pago hasta el {ends_on}. La "
                        "rematrícula ya cerró: si tienes dudas, acércate a Registro.")
SEAT_RELEASED_MISSING_CLOSED = ("Se liberó tu lugar en el grupo {code} porque no registramos tu pago hasta el "
                                "{ends_on}. Faltaba: {missing}. La rematrícula ya cerró: si tienes dudas, acércate a "
                                "Registro.")
SEAT_RELEASED_BLOCKED = "Se liberó tu lugar en el grupo {code} porque no registramos tu pago hasta el {ends_on}."
MISSING_SEPARATOR = "; "

DOCUMENT_LAPSED_TITLE = "Tu documento venció"
_DOCUMENT_SAFE = ("La aprobación de tu documento venció el {ends_on}. Tu pago de la rematrícula de {term_code} está "
                  "seguro y tu lugar en el grupo {code} sigue reservado. ")
DOCUMENT_LAPSED = _DOCUMENT_SAFE + "Sube tu documento de nuevo."
DOCUMENT_LAPSED_IN_REVIEW = _DOCUMENT_SAFE + "Estamos revisando el nuevo."
_COURSE_DOCUMENT_SAFE = ("La aprobación de tu documento venció el {date}. Tu pago del curso de {subject} está "
                         "seguro. ")
INTENSIVE_DOCUMENT_LAPSED = _COURSE_DOCUMENT_SAFE + "Sube tu documento de nuevo para quedar inscrito."
INTENSIVE_DOCUMENT_LAPSED_IN_REVIEW = _COURSE_DOCUMENT_SAFE + "Estamos revisando el nuevo."

TERM_REVIEW_TITLE = "Registro está revisando tu caso"
TERM_REVIEW = ("Tu plazo para pagar la rematrícula de {term_code} terminó el {ends_on}. Registro está revisando tu caso "
               "y tu lugar en el grupo {code} sigue reservado. No pagues todavía; te avisaremos.")
TERM_EXTENDED_TITLE = "Registro te dio más plazo"
TERM_EXTENDED = "Puedes pagar tu rematrícula de {term_code} hasta el {ends_on}."
TERM_EXTENDED_PAUSED = ("Registro te dio plazo hasta el {ends_on} para tu rematrícula de {term_code}. No pagues "
                        "todavía: hay una revisión pendiente y te avisaremos.")
REGISTRO_RELEASED = ("Registro liberó tu lugar en el grupo {code}: el plazo para pagar terminó el {ends_on}. Si tienes "
                     "dudas, acércate a Registro.")
REGISTRO_RELEASED_OPEN = ("Registro liberó tu lugar en el grupo {code}: el plazo para pagar terminó el {ends_on}. "
                          "Puedes volver a elegir mientras la rematrícula esté abierta.")
REGISTRO_RELEASED_CLOSED = ("Registro liberó tu lugar en el grupo {code}: el plazo para pagar terminó el {ends_on}. La "
                            "rematrícula ya cerró: si tienes dudas, acércate a Registro.")


PAID_IN_FAVOUR = "Los {amount} que pagaste siguen a tu favor."
TERM_OVER = ("Tu lugar en el grupo {code} sigue reservado por ahora, pero el plazo para pagar terminó el {ends_on}. "
             "Si pagaste hasta ese día, el próximo reporte de pagos lo valida. Si no, tu lugar puede liberarse, y si "
             "pagas ahora, Registro revisará ese pago.")
TERM_ENDING_TITLE = "Mañana vence tu plazo de pago"
TERM_ENDING = ("Completa el primer pago de tu rematrícula hasta el {ends_on} para no perder tu lugar en el grupo "
               "{code}.")
REQUEST_ANNULLED_TITLE = "Registro anuló tu solicitud de rematrícula"
REQUEST_ANNULLED = ("Registro anuló tu solicitud de rematrícula de {term_code} y se liberó tu lugar en el grupo "
                    "{code}. Si tienes dudas, acércate a Registro.")
REQUEST_ANNULLED_PAID = ("Registro anuló tu solicitud de rematrícula de {term_code} y se liberó tu lugar en el grupo "
                         "{code}. Registro revisará tu pago con Finanzas. Si tienes dudas, acércate a Registro.")
REQUEST_RESTORED_TITLE = "Registro reabrió tu solicitud de rematrícula"
REQUEST_RESTORED = ("Registro reabrió tu solicitud de rematrícula de {term_code} y reservó tu lugar en el grupo "
                    "{code}.")
# Shown in the portal, not sent.
ANNULLED_NOTICE = "Registro anuló tu solicitud de rematrícula. Si tienes dudas, acércate a Registro."
ANNULLED_CHOICE_BLOCKED = ("Registro tiene a cargo el pago de tu solicitud anulada: no puedes volver a elegir. "
                           "Acércate a Registro.")
GROUP_CHANGED_TITLE = "Cambió tu grupo principal"
GROUP_CHANGED = ("Registro cambió tu grupo principal de {from_code} a {to_code} en la rematrícula de {term_code}. "
                 "Motivo: {reason}")
CHANGE_RECEIVED_TITLE = "Recibimos tu pedido de cambio"
CHANGE_RECEIVED = "Registro revisará tu pedido de cambio en la rematrícula de {term_code}. Te avisaremos."
CHANGE_REGISTERED = "Registro anotó un cambio para tu rematrícula de {term_code}. Te avisaremos cuando esté hecho."
CHANGE_COMPLETED_TITLE = "Tu cambio fue realizado"
CHANGE_COMPLETED = "Registro realizó el cambio en tu rematrícula de {term_code}. Revisa tu horario y tu comprobante."
CHANGE_REJECTED_TITLE = "Tu pedido de cambio fue rechazado"
CHANGE_REJECTED = "Registro rechazó tu pedido de cambio en la rematrícula de {term_code}. Motivo: {reason}"
CHANGE_AMOUNT_TITLE = "Finanzas revisó tu retiro de materias"
CHANGE_AMOUNT_NEW = "Se aplica el nuevo monto de tu rematrícula de {term_code}: {amount} en el periodo."
CHANGE_AMOUNT_KEPT = "Se mantiene el monto anterior de tu rematrícula de {term_code}: {amount} en el periodo."
MIGRATION_APPROVED_TITLE = "Tu documento migratorio fue aprobado"
MIGRATION_APPROVED = "Registro aprobó tu documento migratorio."
MIGRATION_REJECTED_TITLE = "Tu documento migratorio fue rechazado"
MIGRATION_REJECTED = "Registro rechazó tu documento migratorio. Motivo: {reason}"
MIGRATION_AUTO_APPROVED = "Tu documento migratorio quedó aprobado."
MIGRATION_AUTO_REJECTED = "Tu documento migratorio no fue aceptado. Motivo: {reason}"
MIGRATION_REOPENED_TITLE = "Tu documento migratorio volvió a revisión"
MIGRATION_REOPENED = "Tu documento migratorio está nuevamente en revisión. Te avisaremos cuando haya una respuesta."
CEDULA_APPROVED_TITLE = "Tu cédula de identidad fue aprobada"
CEDULA_APPROVED = "Registro aprobó tu cédula de identidad."
CEDULA_REJECTED_TITLE = "Tu cédula de identidad fue rechazada"
CEDULA_REJECTED = "Registro rechazó tu cédula de identidad. Motivo: {reason}"
CEDULA_REOPENED_TITLE = "Tu cédula de identidad volvió a revisión"
CEDULA_REOPENED = "Tu cédula de identidad está nuevamente en revisión. Te avisaremos cuando haya una respuesta."
INTENSIVE_COMPLETED_TITLE = "Tu inscripción al curso intensivo fue realizada"
INTENSIVE_COMPLETED = "Registro realizó tu inscripción al curso intensivo de {subject}."
INTENSIVE_COVERED_TITLE = "Mínimo alcanzado"
INTENSIVE_COVERED = ("El curso intensivo de {subject} alcanzó el mínimo de inscritos. "
                     "Registro todavía tiene que confirmarlo.")
INTENSIVE_CONFIRMED_TITLE = "Curso confirmado"
INTENSIVE_CONFIRMED = ("El curso intensivo de {subject} fue confirmado. "
                       "Revisa el pago y el horario en la sección de intensivos.")
INTENSIVE_CANCELLED_TITLE = "Tu curso intensivo fue cancelado"
INTENSIVE_CANCELLED = "El curso intensivo de {subject} fue cancelado. Motivo: {reason}"
INTENSIVE_ENROLLED_TITLE = "Quedaste inscrito en el curso intensivo"
INTENSIVE_ENROLLED = "Validamos tu pago: quedaste inscrito en el curso intensivo de {subject}."
INTENSIVE_ENROLLED_FREE = "Quedaste inscrito en el curso intensivo de {subject}: no tenías nada que pagar."
INTENSIVE_EXPIRED_TITLE = "Tu solicitud al curso intensivo fue anulada"
INTENSIVE_EXPIRED = ("Tu solicitud al curso intensivo de {subject} fue anulada porque no registramos tu pago "
                     "hasta el {date}.")
INTENSIVE_NOT_OPENED_PAID = ("El curso intensivo de {subject} no se abrirá. Registro revisará tu pago con "
                             "Finanzas.")
INTENSIVE_ANNULLED = "Registro anuló tu solicitud al curso intensivo de {subject}. Motivo: {reason}"
INTENSIVE_ANNULLED_PAID_TITLE = "Tu inscripción al curso intensivo fue anulada"
INTENSIVE_ANNULLED_PAID = "Registro anuló tu inscripción al curso intensivo de {subject}. Revisará tu pago con Finanzas."
WINDOW_OPENED_TITLE = "Se abrió la rematrícula"
WINDOW_OPENED = ("La rematrícula de {term_code} está abierta del {starts_on} al {ends_on}. Elige tu grupo y tus "
                 "materias a tiempo.")
WINDOW_REMINDER_3D_TITLE = "La rematrícula cierra en 3 días"
WINDOW_REMINDER_3D = "La rematrícula de {term_code} cierra el {ends_on} y todavía no elegiste tu grupo y tus materias."
WINDOW_REMINDER_LAST_TITLE = "Hoy es el último día de rematrícula"
WINDOW_REMINDER_LAST = "La rematrícula de {term_code} cierra hoy y todavía no elegiste tu grupo y tus materias."
INTENSIVE_REMINDER_3D_TITLE = "La inscripción al curso intensivo cierra en 3 días"
INTENSIVE_REMINDER_3D = "Inscríbete en el curso intensivo de {subject} hasta el {ends_on}."
INTENSIVE_REMINDER_LAST_TITLE = "Hoy es el último día para inscribirte al curso intensivo"
INTENSIVE_REMINDER_LAST = "Hoy cierra la inscripción al curso intensivo de {subject}."

# Exam system notices (UPDS Cobija S7). The dated and the scored variants come first: a template with a field at the
# end would also match their text.
EXAM_ASSIGNED_TITLE = "Tienes un examen asignado"
EXAM_ASSIGNED_DATED = "Se te asignó el examen «{exam_title}» de {subject} para el {starts_at}."
EXAM_ASSIGNED = "Se te asignó el examen «{exam_title}» de {subject}."
EXAM_RESULT_TITLE = "Ya está tu resultado del examen"
EXAM_RESULT_SCORED = "Ya puedes ver tu resultado de «{exam_title}» de {subject}: {score} de {max_score}."
EXAM_RESULT = "Ya puedes ver tu resultado de «{exam_title}» de {subject}."

STUDENT_PAIRS: list[tuple[str, str]] = [
    (SUPPORT_ANSWERED_TITLE, "Respondemos sua consulta"),
    (SUPPORT_ANSWERED, "O Registro respondeu sua consulta «{subject}». Abra-a em Ajuda para ler a resposta."),
    (SUPPORT_CLOSED_TITLE, "Sua consulta foi resolvida"),
    (SUPPORT_CLOSED, "A consulta «{subject}» foi resolvida. Você pode reabri-la respondendo em até 30 dias."),
    (REENROLLMENT_OBSERVED_TITLE, "Sua rematrícula tem uma observação"),
    (REENROLLMENT_OBSERVED,
     "O Registro fez uma observação na sua solicitação de rematrícula de {term_code}. Motivo: {reason}"),
    (REENROLLMENT_COMPLETED_TITLE, "Sua rematrícula foi realizada"),
    (REENROLLMENT_COMPLETED,
     "O Registro realizou sua rematrícula de {term_code}. Agora você já pode baixar seu comprovante."),
    (CHOICE_SAVED_TITLE, "Guardamos sua escolha"),
    (CHOICE_SAVED, "Sua vaga na turma {code} fica reservada. O primeiro pagamento deve ser feito até {ends_on}."),
    (CHOICE_SAVED_PAID,
     "Sua vaga na turma {code} fica reservada e seu pagamento já está registrado. Sua solicitação será enviada ao "
     "Registro quando seu documento for aprovado."),
    (CHOICE_SAVED_PAUSED,
     "Sua vaga na turma {code} fica reservada. O prazo para pagar começa quando o Registro terminar a análise."),
    (TERM_OVER,
     "Sua vaga na turma {code} continua reservada por enquanto, mas o prazo para pagar terminou em {ends_on}. Se você "
     "pagou até esse dia, o próximo relatório de pagamentos confirma. Se não, sua vaga pode ser liberada, e se você "
     "pagar agora, o Registro vai analisar esse pagamento."),
    (PLAN_REVIEW_TITLE, "Seu plano de pagamento está em análise"),
    (PLAN_REVIEW,
     "O Registro está analisando com o Financeiro seu plano de pagamento de {term_code}. Não pague ainda; "
     "avisaremos você."),
    (PAYMENT_REVIEW_TITLE, "Estamos analisando seu pagamento"),
    (PAYMENT_REVIEW,
     "Recebemos seu pagamento da rematrícula de {term_code} e o Registro está analisando. Não pague ainda; "
     "avisaremos você."),
    (PLAN_READY_TITLE, "Seu plano de pagamento já está pronto"),
    (PLAN_READY, "Você já pode pagar sua rematrícula de {term_code}: o prazo vai até {ends_on}."),
    (PLAN_READY_PAUSED,
     "Seu plano de pagamento de {term_code} já está pronto. Não pague ainda: o prazo para pagar começa quando o "
     "Registro aprovar seu documento."),
    (REQUEST_SENT_TITLE, "Validamos seu pagamento"),
    (REQUEST_SENT, "Validamos seu pagamento e enviamos sua solicitação de rematrícula de {term_code} ao Registro."),
    (SEAT_RELEASED_TITLE, "Sua vaga foi liberada"),
    (DOCUMENT_LAPSED_TITLE, "Seu documento venceu"),
    (DOCUMENT_LAPSED,
     "A aprovação do seu documento venceu em {ends_on}. Seu pagamento da rematrícula de {term_code} está seguro e sua "
     "vaga na turma {code} continua reservada. Envie seu documento novamente."),
    (DOCUMENT_LAPSED_IN_REVIEW,
     "A aprovação do seu documento venceu em {ends_on}. Seu pagamento da rematrícula de {term_code} está seguro e sua "
     "vaga na turma {code} continua reservada. Estamos analisando o novo."),
    (INTENSIVE_DOCUMENT_LAPSED,
     "A aprovação do seu documento venceu em {date}. Seu pagamento do curso de {subject} está seguro. Envie seu "
     "documento novamente para ficar inscrito."),
    (INTENSIVE_DOCUMENT_LAPSED_IN_REVIEW,
     "A aprovação do seu documento venceu em {date}. Seu pagamento do curso de {subject} está seguro. Estamos "
     "analisando o novo."),
    (TERM_REVIEW_TITLE, "O Registro está analisando seu caso"),
    (TERM_REVIEW,
     "Seu prazo para pagar a rematrícula de {term_code} terminou em {ends_on}. O Registro está analisando seu caso e "
     "sua vaga na turma {code} continua reservada. Não pague ainda; avisaremos você."),
    (TERM_EXTENDED_TITLE, "O Registro deu mais prazo a você"),
    (TERM_EXTENDED_PAUSED,
     "O Registro deu prazo até {ends_on} para sua rematrícula de {term_code}. Não pague ainda: há uma análise "
     "pendente e avisaremos você."),
    (TERM_EXTENDED, "Você pode pagar sua rematrícula de {term_code} até {ends_on}."),
    (REGISTRO_RELEASED_OPEN,
     "O Registro liberou sua vaga na turma {code}: o prazo para pagar terminou em {ends_on}. Você pode escolher de "
     "novo enquanto a rematrícula estiver aberta."),
    (REGISTRO_RELEASED_CLOSED,
     "O Registro liberou sua vaga na turma {code}: o prazo para pagar terminou em {ends_on}. A rematrícula já "
     "encerrou: se tiver dúvidas, procure o Registro."),
    (REGISTRO_RELEASED,
     "O Registro liberou sua vaga na turma {code}: o prazo para pagar terminou em {ends_on}. Se tiver dúvidas, "
     "procure o Registro."),
    (PAID_IN_FAVOUR, "Os {amount} que você pagou continuam a seu favor."),
    # The longer variant first: the shorter templates would also match its text.
    (SEAT_RELEASED_MISSING_CLOSED,
     "Sua vaga na turma {code} foi liberada porque não registramos seu pagamento até {ends_on}. Faltava: {missing}. "
     "A rematrícula já encerrou: se tiver dúvidas, procure o Registro."),
    (SEAT_RELEASED_CLOSED,
     "Sua vaga na turma {code} foi liberada porque não registramos seu pagamento até {ends_on}. A rematrícula já "
     "encerrou: se tiver dúvidas, procure o Registro."),
    (SEAT_RELEASED_MISSING,
     "Sua vaga na turma {code} foi liberada porque não registramos seu pagamento até {ends_on}. Faltava: {missing}. "
     "Você pode escolher de novo enquanto a rematrícula estiver aberta."),
    (SEAT_RELEASED,
     "Sua vaga na turma {code} foi liberada porque não registramos seu pagamento até {ends_on}. Você pode escolher "
     "de novo enquanto a rematrícula estiver aberta."),
    (SEAT_RELEASED_BLOCKED,
     "Sua vaga na turma {code} foi liberada porque não registramos seu pagamento até {ends_on}."),
    (TERM_ENDING_TITLE, "Seu prazo de pagamento vence amanhã"),
    (TERM_ENDING,
     "Faça o primeiro pagamento da sua rematrícula até {ends_on} para não perder sua vaga na turma {code}."),
    (REQUEST_ANNULLED_TITLE, "O Registro anulou sua solicitação de rematrícula"),
    # The paid variant first: the shorter template would also match its text.
    (REQUEST_ANNULLED_PAID,
     "O Registro anulou sua solicitação de rematrícula de {term_code} e sua vaga na turma {code} foi liberada. O "
     "Registro vai revisar seu pagamento com o setor financeiro. Se tiver dúvidas, procure o Registro."),
    (REQUEST_ANNULLED,
     "O Registro anulou sua solicitação de rematrícula de {term_code} e sua vaga na turma {code} foi liberada. Se "
     "tiver dúvidas, procure o Registro."),
    (REQUEST_RESTORED_TITLE, "O Registro reabriu sua solicitação de rematrícula"),
    (REQUEST_RESTORED,
     "O Registro reabriu sua solicitação de rematrícula de {term_code} e reservou sua vaga na turma {code}."),
    (ANNULLED_NOTICE, "O Registro anulou sua solicitação de rematrícula. Se tiver dúvidas, procure o Registro."),
    (ANNULLED_CHOICE_BLOCKED,
     "O Registro está responsável pelo pagamento da sua solicitação anulada: você não pode escolher de novo. "
     "Procure o Registro."),
    (GROUP_CHANGED_TITLE, "Sua turma principal foi alterada"),
    (GROUP_CHANGED,
     "O Registro alterou sua turma principal de {from_code} para {to_code} na rematrícula de {term_code}. "
     "Motivo: {reason}"),
    (CHANGE_RECEIVED_TITLE, "Recebemos seu pedido de mudança"),
    (CHANGE_RECEIVED, "O Registro vai analisar seu pedido de mudança na rematrícula de {term_code}. Avisaremos você."),
    (CHANGE_REGISTERED,
     "O Registro anotou uma mudança para sua rematrícula de {term_code}. Avisaremos quando estiver feita."),
    (CHANGE_COMPLETED_TITLE, "Sua mudança foi realizada"),
    (CHANGE_COMPLETED,
     "O Registro realizou a mudança na sua rematrícula de {term_code}. Confira seu horário e seu comprovante."),
    (CHANGE_REJECTED_TITLE, "Seu pedido de mudança foi recusado"),
    (CHANGE_REJECTED,
     "O Registro recusou seu pedido de mudança na rematrícula de {term_code}. Motivo: {reason}"),
    (CHANGE_AMOUNT_TITLE, "O Financeiro analisou sua desistência de disciplinas"),
    (CHANGE_AMOUNT_NEW, "Aplica-se o novo valor da sua rematrícula de {term_code}: {amount} no período."),
    (CHANGE_AMOUNT_KEPT, "O valor anterior da sua rematrícula de {term_code} é mantido: {amount} no período."),
    (MIGRATION_APPROVED_TITLE, "Seu documento migratório foi aprovado"),
    (MIGRATION_APPROVED, "O Registro aprovou seu documento migratório."),
    (MIGRATION_REJECTED_TITLE, "Seu documento migratório foi rejeitado"),
    (MIGRATION_REJECTED, "O Registro rejeitou seu documento migratório. Motivo: {reason}"),
    (MIGRATION_AUTO_APPROVED, "Seu documento migratório foi aprovado."),
    (MIGRATION_AUTO_REJECTED, "Seu documento migratório não foi aceito. Motivo: {reason}"),
    (MIGRATION_REOPENED_TITLE, "Seu documento migratório voltou para análise"),
    (MIGRATION_REOPENED, "Seu documento migratório está novamente em análise. Avisaremos quando houver uma resposta."),
    (CEDULA_APPROVED_TITLE, "Sua cédula de identidade foi aprovada"),
    (CEDULA_APPROVED, "O Registro aprovou sua cédula de identidade."),
    (CEDULA_REJECTED_TITLE, "Sua cédula de identidade foi rejeitada"),
    (CEDULA_REJECTED, "O Registro rejeitou sua cédula de identidade. Motivo: {reason}"),
    (CEDULA_REOPENED_TITLE, "Sua cédula de identidade voltou para análise"),
    (CEDULA_REOPENED,
     "Sua cédula de identidade está novamente em análise. Avisaremos quando houver uma resposta."),
    (INTENSIVE_COMPLETED_TITLE, "Sua inscrição no curso intensivo foi realizada"),
    (INTENSIVE_COMPLETED, "O Registro realizou sua inscrição no curso intensivo de {subject}."),
    (INTENSIVE_COVERED_TITLE, "Mínimo atingido"),
    (INTENSIVE_COVERED,
     "O curso intensivo de {subject} atingiu o mínimo de inscritos. O Registro ainda precisa fazer a confirmação."),
    (INTENSIVE_CONFIRMED_TITLE, "Curso confirmado"),
    (INTENSIVE_CONFIRMED,
     "O curso intensivo de {subject} foi confirmado. Confira o pagamento e o horário na seção de intensivos."),
    (INTENSIVE_CANCELLED_TITLE, "Seu curso intensivo foi cancelado"),
    (INTENSIVE_CANCELLED, "O curso intensivo de {subject} foi cancelado. Motivo: {reason}"),
    (INTENSIVE_ENROLLED_TITLE, "Sua inscrição no curso intensivo está confirmada"),
    (INTENSIVE_ENROLLED, "Validamos seu pagamento: você está inscrito no curso intensivo de {subject}."),
    (INTENSIVE_ENROLLED_FREE, "Você está inscrito no curso intensivo de {subject}: não havia nada a pagar."),
    (INTENSIVE_EXPIRED_TITLE, "Sua solicitação do curso intensivo foi anulada"),
    (INTENSIVE_EXPIRED,
     "Sua solicitação do curso intensivo de {subject} foi anulada porque não registramos seu pagamento até {date}."),
    (INTENSIVE_NOT_OPENED_PAID,
     "O curso intensivo de {subject} não será aberto. O Registro vai revisar seu pagamento com o setor financeiro."),
    (INTENSIVE_ANNULLED, "O Registro anulou sua solicitação do curso intensivo de {subject}. Motivo: {reason}"),
    (INTENSIVE_ANNULLED_PAID_TITLE, "Sua inscrição no curso intensivo foi anulada"),
    (INTENSIVE_ANNULLED_PAID,
     "O Registro anulou sua inscrição no curso intensivo de {subject}. Vai revisar seu pagamento com o setor "
     "financeiro."),
    (WINDOW_OPENED_TITLE, "A rematrícula foi aberta"),
    (WINDOW_OPENED,
     "A rematrícula de {term_code} está aberta de {starts_on} a {ends_on}. Escolha sua turma e suas disciplinas "
     "a tempo."),
    (WINDOW_REMINDER_3D_TITLE, "A rematrícula fecha em 3 dias"),
    (WINDOW_REMINDER_3D,
     "A rematrícula de {term_code} fecha em {ends_on} e você ainda não escolheu sua turma e suas disciplinas."),
    (WINDOW_REMINDER_LAST_TITLE, "Hoje é o último dia de rematrícula"),
    (WINDOW_REMINDER_LAST,
     "A rematrícula de {term_code} fecha hoje e você ainda não escolheu sua turma e suas disciplinas."),
    (INTENSIVE_REMINDER_3D_TITLE, "A inscrição no curso intensivo fecha em 3 dias"),
    (INTENSIVE_REMINDER_3D, "Inscreva-se no curso intensivo de {subject} até {ends_on}."),
    (INTENSIVE_REMINDER_LAST_TITLE, "Hoje é o último dia para se inscrever no curso intensivo"),
    (INTENSIVE_REMINDER_LAST, "Hoje fecha a inscrição no curso intensivo de {subject}."),
    (EXAM_ASSIGNED_TITLE, "Você tem uma prova atribuída"),
    (EXAM_ASSIGNED_DATED, "A prova «{exam_title}» de {subject} foi atribuída a você para {starts_at}."),
    (EXAM_ASSIGNED, "A prova «{exam_title}» de {subject} foi atribuída a você."),
    (EXAM_RESULT_TITLE, "Seu resultado da prova já está disponível"),
    (EXAM_RESULT_SCORED, "Você já pode ver seu resultado de «{exam_title}» de {subject}: {score} de {max_score}."),
    (EXAM_RESULT, "Você já pode ver seu resultado de «{exam_title}» de {subject}."),
]


def subject_label(subject) -> str:
    """``Name (CODE)`` of an academic subject."""
    return f"{subject.name} ({subject.code})"


def day(value: date) -> str:
    """``dd/mm/yyyy``, the way the portals show dates."""
    return value.strftime("%d/%m/%Y")
