// Student portal copy in Brazilian Portuguese; the type forces every key of the Spanish dictionary.
import type { es } from './es.ts'

export const ptBR = {
  // lang
  "lang.label": "Idioma do portal",
  "lang.es": "Espanhol",
  "lang.pt": "Português",
  "lang.flag.es": "Bandeira da Espanha",
  "lang.flag.pt": "Bandeira do Brasil",

  // notFound
  "notFound.title": "Esta página está sem pulso.",
  "notFound.message": "Fizemos todos os exames e não há mais nada a fazer. Você, por outro lado, está ótimo.",
  "notFound.tag": "URGÊNCIA · DIAGNÓSTICO 404",
  "notFound.cta": "Voltar para a recepção",
  "notFound.region": "Erro 404",

  // common
  "common.moreInfo": "Mais informações",
  "common.valueOf": "{value} de {max}",

  // nav
  "nav.label": "Navegação",

  // receipt
  "receipt.total": "Total",

  // step
  "step.done": "concluído",
  "step.current": "atual",
  "step.pending": "pendente",

  // loader
  "loader.sending": "Enviando sua solicitação",

  // portal
  "portal.title": "Portal do estudante",

  // access
  "access.rule.length": "Pelo menos 8 caracteres",
  "access.rule.upper": "Uma letra maiúscula",
  "access.rule.lower": "Uma letra minúscula",
  "access.rule.digit": "Um número",
  "access.rule.match": "As duas senhas coincidem",
  "access.strength.weak": "Fraca",
  "access.strength.regular": "Regular",
  "access.strength.good": "Boa",
  "access.strength.strong": "Forte",
  "access.strength.label": "Segurança da senha",
  "access.eye.show": "Mostrar senha",
  "access.eye.hide": "Ocultar senha",
  "access.eye.showAll": "Mostrar senhas",
  "access.eye.hideAll": "Ocultar senhas",
  "access.rules.label": "Requisitos da senha",
  "access.rule.ok": ": cumprido",
  "access.rule.pending": ": pendente",
  "access.rules.progress": "{done} de {total} requisitos cumpridos",

  // login
  "login.eyebrow": "Estudantes",
  "login.lead": "Entre com seu número de documento. Na primeira vez, use a senha temporária que o Registro lhe entregou.",
  "login.document": "Número do documento",
  "login.documentPlaceholder": "Ex.: 7485000 ou I-11626046",
  "login.password": "Senha",
  "login.passwordPlaceholder": "Sua senha",
  "login.error": "Não foi possível entrar. Tente novamente.",
  "login.submit": "Entrar",
  "login.forgot": "Esqueceu sua senha? Peça uma nova senha temporária ao Registro.",

  // pw
  "pw.eyebrow": "Sua conta",
  "pw.title": "Crie sua senha",
  "pw.leadChange": "Altere sua senha do portal.",
  "pw.leadForced": "Antes de continuar, substitua a senha temporária por uma senha sua.",
  "pw.current": "Senha atual",
  "pw.whichLabel": "Qual senha usar",
  "pw.whichTip": "Senha atual (a temporária, se for seu primeiro acesso): é a que o Registro lhe entregou.",
  "pw.currentPlaceholder": "Senha atual",
  "pw.new": "Nova senha",
  "pw.confirm": "Repita a nova senha",
  "pw.confirmPlaceholder": "Repita-a",
  "pw.error": "Não foi possível alterar a senha.",
  "pw.submit": "Salvar senha",

  // nav
  "nav.home": "Início",
  "nav.schedule": "Meu horário",
  "nav.schedule.short": "Horário",
  "nav.reenroll": "Rematrícula",
  "nav.history": "Histórico acadêmico",
  "nav.history.short": "Histórico",
  "nav.courses": "Cursos de verão e inverno",
  "nav.courses.short": "Cursos",
  "nav.main": "Principal",
  "nav.exams": "Provas",

  // exams
  "exams.title": "Provas",
  "exams.opening": "Estamos levando você ao sistema de provas…",
  "exams.error.unavailable": "O acesso ao sistema de provas ainda não está disponível. Consulte o Registro.",
  "exams.error.generic": "Não conseguimos abrir o sistema de provas. Tente novamente em alguns minutos.",
  "exams.retry": "Tentar novamente",
  "exams.back": "Voltar ao início",

  // shell
  "shell.theme": "Alterar tema",
  "theme.title": "Tema",
  "theme.group": "Tema da interface",
  "theme.light": "Claro",
  "theme.dark": "Escuro",
  "theme.system": "Sistema",
  "shell.account": "Conta",
  "shell.accountOf": "Conta de {name}",
  "shell.doc": "Doc. {number}",
  "shell.plan": "Plano {plan}",
  "shell.changePassword": "Alterar senha",
  "shell.logout": "Sair",

  // history
  "history.eyebrow": "Seu curso",
  "history.lead": "Suas disciplinas por período, com a nota final e o avanço do seu curso.",
  "history.loadError": "Não foi possível carregar seu histórico.",
  "history.loading": "Carregando histórico",
  "history.emptyTitle": "Nenhuma disciplina registrada",
  "history.emptyText": "Você ainda não tem disciplinas no seu histórico acadêmico.",

  // shift
  "shift.M": "Manhã",
  "shift.T": "Tarde",
  "shift.N": "Noite",

  // shiftTurno
  "shiftTurno.M": "Turno da manhã",
  "shiftTurno.T": "Turno da tarde",
  "shiftTurno.N": "Turno da noite",
  "shiftTurno.other": "Turno {shift}",

  // weekday
  "weekday.monday": "segunda-feira",
  "weekday.tuesday": "terça-feira",
  "weekday.wednesday": "quarta-feira",
  "weekday.thursday": "quinta-feira",
  "weekday.friday": "sexta-feira",
  "weekday.saturday": "sábado",
  "weekday.sunday": "domingo",

  // weekdayCap
  "weekdayCap.monday": "Segunda-feira",
  "weekdayCap.tuesday": "Terça-feira",
  "weekdayCap.wednesday": "Quarta-feira",
  "weekdayCap.thursday": "Quinta-feira",
  "weekdayCap.friday": "Sexta-feira",
  "weekdayCap.saturday": "Sábado",
  "weekdayCap.sunday": "Domingo",

  // record
  "record.aprobado": "Aprovado",
  "record.reprobado": "Reprovado",
  "record.retirado": "Retirado",
  "record.pendiente": "Em andamento",

  // request
  "request.pendiente": "Em análise",
  "request.realizada": "Concluída",
  "request.observada": "Com observação",
  "request.anulada": "Cancelada",

  // courseStatus
  "courseStatus.closed": "Encerrado",
  "courseStatus.open": "Inscrição aberta",
  "courseStatus.scheduled": "Agendado",
  "courseStatus.expired": "Inscrição encerrada",

  // term
  "term.summer": "Verão {year}",
  "term.winter": "Inverno {year}",

  // price
  "price.final": "Preço fixo",
  "price.estimate": "Estimado: diminui se mais pessoas se inscreverem",
  "price.labelFinal": "{amount} (fixo)",
  "price.labelEstimate": "{amount} (estimado)",

  // activity
  "activity.theory": "Teoria",
  "activity.practice": "Prática",

  // source
  "source.recursado": "Repetição",
  "source.pendiente": "Pendente",
  "source.intensivo": "Intensivo",

  // teacher
  "teacher.unassigned": "Professor a definir",

  // schedule
  "schedule.upcoming": "Vigente a partir de {date}",
  "schedule.emptyWeek": "Você não tem aulas no horário publicado.",
  "schedule.emptyToday": "Você não tem aulas hoje.",
  "schedule.emptyUpcoming": "Não há um horário próximo publicado.",

  // pay
  "pay.ok": "Seus pagamentos estão em dia",
  "pay.bad": "Você tem pagamentos pendentes",
  "pay.neutral": "O Registro ainda não controla seus pagamentos nesta rematrícula",
  "pay.lastImport": "Último relatório importado em {date}",
  "pay.noImport": "Nenhum relatório de pagamentos foi importado ainda",

  // blocked
  "blocked.requires": "Requer aprovação em {list}",

  // item
  "item.unassigned": "A definir",
  "item.scheduleTbd": "Horário a definir",
  "item.schedulePublishing": "Grupo atribuído; o horário será publicado em breve",

  // migration
  "migration.badge.ok": "Regularizado",
  "migration.badge.pending": "Não regularizado",

  // history
  "history.summary.label": "Resumo do seu avanço",
  "history.avg.label": "Média do período",
  "history.avg.labelOf": "Média do período {term}",
  "history.avg.tipLabel": "O que é a média do período",
  "history.avg.tip": "Média das notas finais das disciplinas aprovadas e reprovadas do último período concluído. É o período que define sua bolsa; as disciplinas retiradas ou em andamento não contam.",
  "history.avg.sub": "de 100 · define sua bolsa",
  "history.ring.label": "Avanço do seu curso",
  "history.ring.tipLabel": "Como o avanço é calculado",
  "history.ring.tip": "Disciplinas aprovadas sobre as que constam no seu histórico; o portal não recebe o total da sua grade.",
  "history.legend.tipLabel": "O que significa «{label}»",
  "history.legend.of": "de {total}",
  "history.legend.approved": "Disciplinas aprovadas",
  "history.legend.approvedTip": "Disciplinas distintas que você aprovou pelo menos uma vez.",
  "history.legend.retake": "A refazer",
  "history.legend.retakeTip": "Disciplinas reprovadas que você ainda não aprovou em um período posterior.",
  "history.legend.inProgress": "Em andamento",
  "history.legend.inProgressTip": "Disciplinas que você está cursando e que ainda não têm nota final.",
  "history.subjects.one": "{count} disciplina",
  "history.subjects.other": "{count} disciplinas",
  "history.toggle": "{period}: {subjects}",
  "history.toggleAvg": "{period}: {subjects}, média {average}",
  "history.intensive": "Curso intensivo",
  "history.average": "Média",

  // subject
  "subject.codeTip": "Código da disciplina no seu plano de estudos.",
  "subject.codeLabel": "Código {code}",
  "subject.oosTipLabel": "O que significa «Fora da grade»",
  "subject.oosTip": "Esta disciplina não pertence à grade do seu plano de estudos atual, mas consta no seu histórico.",
  "subject.oos": "Fora da grade",
  "subject.gradeOf": "Nota de {name}",
  "subject.gradeText": "{grade} de 100",

  // semester
  "semester.1": "Primeiro semestre",
  "semester.2": "Segundo semestre",
  "semester.3": "Terceiro semestre",
  "semester.4": "Quarto semestre",
  "semester.5": "Quinto semestre",
  "semester.6": "Sexto semestre",
  "semester.7": "Sétimo semestre",
  "semester.8": "Oitavo semestre",
  "semester.9": "Nono semestre",
  "semester.10": "Décimo semestre",
  "semester.n": "Semestre {n}",

  // home
  "home.welcome": "Damos as boas-vindas: sua rematrícula, seu histórico e seu horário em um só lugar.",
  "home.noWindow": "Ainda não há uma rematrícula agendada.",
  "home.open": "aberta",
  "home.closed": "fechada",
  "home.closes": " Você pode ajustá-la até {date}.",
  "home.notSent": "Sua rematrícula {term} está {state} e você ainda não enviou sua solicitação.",
  "home.sent": "Sua rematrícula {term} está {state} e sua solicitação está **{status}**.{closes}",
  "home.eyebrowSemester": " · Semestre {n}",
  "home.hello": "Olá",
  "home.helloName": "Olá, {name}",
  "home.chip.semester": "Semestre {n}",
  "home.chip.semesterTip": "Você deve cursar o semestre {n} do seu plano.",
  "home.chip.scholarshipNone": "Ainda não há notas finais para calcular sua bolsa.",
  "home.chip.scholarship": "Bolsa conforme sua média de {term}: {average}. É mantida se você não reprovou em nenhuma disciplina.",
  "home.chip.planTip": "Seu plano de estudos é {plan}.",
  "home.chip.plan": "Plano {plan}",
  "home.history": "Meu histórico",
  "home.poster.label": "Situação da sua rematrícula",
  "home.poster.loading": "Carregando sua rematrícula",
  "home.poster.title": "Rematrícula {term}",
  "home.poster.titlePlain": "Rematrícula",
  "home.pill.unsent": "Não enviada",
  "home.pill.noRequest": "Sem solicitação",
  "home.cancelled.title": "Você cancelou sua solicitação de rematrícula.",
  "home.cancelled.open": "Você pode enviá-la novamente em Rematrícula enquanto estiver aberta.",
  "home.cancelled.closed": "A rematrícula não está aberta neste momento.",
  "home.error.title": "Não foi possível carregar sua rematrícula.",
  "home.error.text": "Tente novamente em alguns minutos; o restante do seu resumo continua disponível.",
  "home.skeleton": "Carregando seu resumo",

  // home hero (student-ux-pass S4): the lead and the main button follow the re-enrollment enablement steps
  "home.hero.migMissing": "Sua rematrícula {term} está aberta. **Envie seu documento migratório**: quando o Registro o aprovar, o pagamento é liberado.",
  "home.hero.migRejected": "O Registro recusou seu documento migratório: {reason}. **Envie seu documento migratório** de novo para seguir com sua rematrícula {term}.",
  "home.hero.migReview": "O Registro está analisando seu documento migratório. Quando o aprovar, o pagamento da sua rematrícula {term} é liberado.",
  "home.hero.payPending": "Sua rematrícula {term} está aberta. **Pagamento pendente**: pague suas parcelas em pagos.upds.edu.bo; sua situação é atualizada quando o Registro importa o próximo relatório.",
  "home.hero.payUnknown": "Sua rematrícula {term} está aberta. O Registro ainda não carregou o controle de pagamentos; tente novamente mais tarde.",
  "home.hero.choose": "Sua rematrícula {term} está aberta e você já pode enviá-la. **Escolha sua turma** até {date}.",
  "home.hero.observed": "Sua solicitação de rematrícula {term} está **com observação**: {label}. Revise a observação para saber o que fazer.",
  "home.hero.observedNoLabel": "Sua solicitação de rematrícula {term} está **com observação**. Revise a observação para saber o que fazer.",
  "home.hero.done": "Sua rematrícula {term} está **concluída**. Você já pode ver seu horário em «Meu horário».",
  "home.hero.closedNone": "A rematrícula {term} está fechada e você não enviou uma solicitação.",
  "cta.upload": "Envie seu documento migratório",
  "cta.pay": "Ver meu pagamento pendente",
  "cta.choose": "Escolha sua turma",
  "cta.fix": "Ver a observação",
  "cta.schedule": "Ver meu horário",
  "career.last": "Último",
  "career.enrolling": "Próximo",
  "career.tip.last": "Último semestre que você cursou: {n}.",
  "stats.careerAverage": "Média de todo o seu curso: {average}",
  // labels of codes (student-ux-pass S6): logo, scholarship categories
  "logo.subtitle": "Portal do estudante",
  "scholarship.sin_beca": "Sem bolsa",
  "scholarship.desafio": "Bolsa Desafio",
  "scholarship.fundador": "Bolsa Fundador",

  // countdown
  "countdown.inProgress": "Em andamento",
  "countdown.min": "Em {n} min",
  "countdown.h": "Em {n} h",
  "countdown.hm": "Em {h} h {m} min",
  "countdown.untilEnd": "para terminar",
  "countdown.untilStart": "para começar",

  // cta
  "cta.view": "Ver minha rematrícula",
  "cta.edit": "Ver minha solicitação",
  "cta.request": "Solicitar rematrícula",

  // stepper
  "stepper.sent": "Enviada",
  "stepper.review": "Em análise",
  "stepper.done": "Concluída",
  "stepper.label": "Situação da sua solicitação de rematrícula",

  // note
  "note.notSent": "Você ainda não a enviou",
  "note.reviewsOnReceipt": "O Registro a analisa quando a recebe",
  "note.openUntil": "Aberta até {date}",
  "note.confirmedOnApproval": "É confirmada quando for aprovada",
  "note.sentOn": "Enviada em {date}",
  "note.alreadySent": "Você já a enviou",
  "note.observed": "Com observação: {label}",
  "note.hasObservation": "Tem uma observação do Registro",
  "note.fixIt": "Corrija-a para que possa ser aprovada",
  "note.cancelledYou": "Você cancelou sua solicitação",
  "note.reviewed": "O Registro já a analisou",
  "note.doneOn": "Concluída em {date}",
  "note.done": "Concluída",
  "note.reviewing": "O Registro está analisando",

  // career
  "career.now": "Agora",
  "career.sem": "Sem. {n}",
  "career.tip.current": "Você está aqui: semestre {n}.",
  "career.tip.target": "Você deve cursar o semestre {n}.",
  "career.tip.retake": "Semestre {n} · você tem disciplinas para refazer.",
  "career.tip.done": "Semestre {n} · completo.",
  "career.tip.pending": "Semestre {n} · ainda não cursado.",
  "career.eyebrow": "Seu curso",
  "career.toSemester": "Você se inscreve no semestre {n}",
  "career.progress": "Seu avanço no curso",
  "career.subjectsOf": "{approved} de {total} disciplinas",
  "career.trackLabel": "Avanço por semestre",
  "career.loadError": "Não foi possível carregar seu avanço.",
  "career.retake.one": "1 disciplina para refazer",
  "career.retake.other": "{count} disciplinas para refazer",
  "career.resolve": "Resolver",
  "career.keyDates": "Datas importantes",
  "career.closes": "A rematrícula {term} encerra",
  "career.editBefore": "Envie sua solicitação antes dessa data",
  "career.viewHistory": "Ver histórico",

  // stat
  "stat.tip.promedio": "Média das notas finais do seu último período concluído: é a que define sua bolsa.",
  "stat.tip.avance": "Porcentagem das disciplinas do seu histórico que você já aprovou. É atualizada quando o Registro lança suas notas.",
  "stat.tip.aprobadas": "Disciplinas distintas que você aprovou pelo menos uma vez, sobre o total de disciplinas do seu histórico.",
  "stat.tip.cuota": "Mensalidade com sua bolsa aplicada, vezes o número de parcelas do período. São valores estimados; as parcelas são pagas em pagos.upds.edu.bo.",

  // notice
  "notice.observedTitle": "Sua solicitação de rematrícula tem uma observação: {label}",
  "notice.observedMessage": "{message} Corrija-a em Rematrícula ou procure o Registro.",
  "notice.goReenroll": "Ir para Rematrícula",
  "notice.doneTitle": "Sua rematrícula {term} foi concluída",
  "notice.doneMessage": "O Registro concluiu sua solicitação. Você já pode ver seu horário em «Meu horário».",
  "notice.close": "Fechar aviso",
  "notice.closeShort": "Fechar",

  // data
  "data.eyebrow": "Meus dados",
  "data.title": "O que o Registro tem sobre você",
  "data.hint": "Se algo estiver errado, avise o Registro.",
  "data.missing": "Sem dado",
  "data.missingTip": "O Registro ainda não tem o seu {field}. Avise o Registro para completá-lo.",
  "data.document": "Documento",
  "data.plan": "Plano de estudos",
  "data.phone": "Celular",
  "data.academicEmail": "E-mail acadêmico",
  "data.personalEmail": "E-mail pessoal",
  "data.nationality": "Nacionalidade",

  // migcheck
  "migcheck.eyebrow": "Situação migratória",

  // stats
  "stats.summary": "Resumo acadêmico",
  "stats.average": "Média",
  "stats.averageTip": "O que é a média",
  "stats.noFinal": "Sem notas finais no seu último período.",
  "stats.lastPeriod": "Média de {term}, a que define sua bolsa",
  "stats.noGrades": "Sem notas",
  "stats.progress": "Avanço do curso",
  "stats.progressTip": "O que é o avanço do curso",
  "stats.progressSub": "das disciplinas do seu histórico",
  "stats.noSubjects": "Sem disciplinas",
  "stats.approved": "Aprovadas",
  "stats.approvedTip": "O que são as disciplinas aprovadas",
  "stats.approvedSub": "disciplinas aprovadas",
  "stats.approvedOf": "de {total}",
  "stats.fee": "Mensalidade",
  "stats.feeTip": "O que é a mensalidade",
  "stats.feeTotal": "{label} · total {total}",
  "stats.scholarshipNote": "As bolsas exigem não ter reprovado em nenhuma disciplina.",
  "stats.informative": "Valores estimados; as parcelas são pagas em pagos.upds.edu.bo.",

  // today
  "today.eyebrow": "Hoje · próxima aula",
  "today.loadError": "Não foi possível carregar seu horário.",
  "today.loading": "Carregando seu horário de hoje",
  "today.classroom": "Sala {name} ({code}).",
  "today.teacher": "Professor responsável: {name}.",
  "today.progress": "Andamento da aula",
  "today.progressText": "{percent} % da aula",
  "today.started": "Começou {time}",
  "today.ends": "Termina {time}",
  "today.later": "Mais aulas de hoje",
  "today.done": "Suas aulas de hoje já terminaram.",
  "today.viewSchedule": "Ver meu horário",

  // group
  "group.full": " · sem vagas",
  "group.free.one": " · {n} vaga livre",
  "group.free.other": " · {n} vagas livres",

  // gate
  "gate.migration": "Para enviar sua rematrícula, você precisa ter um documento migratório aprovado.",
  "gate.noControl": "O Registro ainda não carregou o controle de pagamentos. Tente novamente mais tarde.",
  "gate.payment": "Para enviar sua rematrícula, você precisa estar em dia no portal de pagamentos: {reason}",
  "gate.reviewFees": "revise suas parcelas",

  // sub
  "sub.noHistory": "Não encontramos seu histórico acadêmico; procure o Registro.",
  "sub.closed": "A rematrícula não está aberta.",
  "sub.done": "Sua rematrícula já foi concluída.",
  "sub.noGroups": "Ainda não há turmas abertas para o seu semestre; consulte o Registro.",
  "sub.pickGroup": "Escolha a turma do seu semestre.",

  // receipt
  "receipt.term": "Rematrícula {term}",
  "receipt.note1": "Valores informativos",
  "receipt.limit": "São cobradas no máximo {n} disciplinas.",

  // seats
  "seats.text": "{free} de {capacity} livres",

  // flow
  "flow.step.sent": "Enviada",
  "flow.step.review": "Em análise",
  "flow.step.done": "Concluída",
  "flow.step.observed": "Com observação",
  "flow.step.cancelled": "Cancelada",
  "flow.hint.pendiente": "Em análise: o Registro ainda não concluiu sua rematrícula.",
  "flow.hint.realizada": "Concluída: o Registro concluiu sua rematrícula.",
  "flow.hint.observada": "Com observação: o Registro encontrou algo a resolver antes de concluir sua rematrícula.",
  "flow.hint.anulada": "Cancelada: você cancelou sua solicitação e liberou suas vagas. Você pode enviá-la novamente enquanto a rematrícula estiver aberta.",

  // chosen
  "chosen.none": "Nenhuma turma escolhida",
  "chosen.noRecursado": "sem repetição",
  "chosen.recursado.one": "{count} repetição",
  "chosen.recursado.other": "{count} repetições",

  // clash
  "clash.msg": "Conflito de horário: {first} ({firstGroup}) e {second} ({secondGroup}) — {day}, das {start} às {end}",

  // next
  "next.noWindow.body": "Quando o Registro abrir uma rematrícula, você poderá escolher sua turma aqui.",
  "next.closed.title": "A rematrícula não está aberta neste momento.",
  "next.closed.body": "Você não precisa fazer nada por enquanto. Quando o Registro a abrir, você poderá enviar sua solicitação nesta página.",
  "next.notSent.title": "Você ainda não enviou sua solicitação.",
  "next.notSent.body": "Escolha sua turma e suas disciplinas, revise seu plano e toque em «Enviar solicitação».{until}",
  "next.notSent.until": " Você tem até {date}.",
  "next.done.title": "Sua rematrícula foi concluída pelo Registro.",
  "next.done.body": "Você não precisa fazer mais nada. Abaixo você vê sua turma, suas disciplinas e seu comprovante.",
  "next.cancelled.title": "Você cancelou sua solicitação.",
  "next.cancelled.open": "Você pode enviá-la novamente quando quiser, enquanto a rematrícula estiver aberta.",
  "next.cancelled.closed": "A rematrícula não está aberta neste momento, então por enquanto você não pode enviá-la.",
  "next.observed.title": "O Registro fez uma observação na sua solicitação: {label}.",
  "next.observed.fallback": "Revise a observação",
  "next.observed.open": "{message}Corrija o indicado. Se precisar mudar a turma ou as disciplinas, cancele sua solicitação e envie uma nova.",
  "next.observed.closed": "{message}A rematrícula não está mais aberta: procure o Registro para resolver.",
  "next.review.title": "O Registro está analisando sua solicitação.",
  "next.review.unpaid": "Para que possa concluí-la, você precisa regularizar suas parcelas em pagos.upds.edu.bo. Confira esta página: aqui você verá o resultado.",
  "next.review.paid": "Seus pagamentos estão em dia. Você não precisa fazer mais nada. Confira esta página: aqui você verá o resultado.",
  "next.review.wait": "Você não precisa fazer mais nada por enquanto. Confira esta página: aqui você verá o resultado.",

  // sent
  "sent.saved.title": "Alterações salvas",
  "sent.sent.title": "Solicitação enviada",

  // confirm
  "confirm.send": "Enviar solicitação",
  "confirm.save": "Salvar alterações",
  "confirm.semester": "Semestre",
  "confirm.group": "Turma",
  "confirm.extras": "Disciplinas extras",
  "confirm.none": "Nenhuma",
  "confirm.total": "Custo estimado do semestre",
  "confirm.sendConsequence": "O Registro a analisa e o resultado aparece nesta página. Os valores são estimados: todas as parcelas são pagas em pagos.upds.edu.bo.",
  "confirm.saveConsequence": "O Registro analisa novamente sua solicitação com essas alterações. Os valores são estimados: todas as parcelas são pagas em pagos.upds.edu.bo.",

  // enab
  "enab.migration": "Documento migratório",
  "enab.payment": "Pagamento",
  "enab.request": "Solicitação",
  "enab.mig.approved": "Aprovado",
  "enab.mig.approvedText": "O Registro aprovou seu documento migratório.",
  "enab.mig.review": "Em análise",
  "enab.mig.reviewText": "O Registro está analisando seu documento. Quando o aprovar, o pagamento será liberado.",
  "enab.mig.rejected": "Rejeitado",
  "enab.mig.rejectedText": "O Registro rejeitou seu documento: {reason}. Envie-o novamente.",
  "enab.mig.noReason": "sem motivo",
  "enab.mig.missing": "Falta enviar",
  "enab.mig.missingText": "Envie uma foto ou um PDF de um dos seus documentos migratórios. Quando o Registro o aprovar, o pagamento será liberado.",
  "enab.pay.locked": "Bloqueado",
  "enab.pay.lockedText": "Será liberado quando o Registro aprovar seu documento migratório.",
  "enab.pay.confirmed": "Confirmado",
  "enab.pay.confirmedText": "Seus pagamentos estão em dia.",
  "enab.pay.pending": "Pendente",
  "enab.pay.pendingText": "Pague no portal de pagamentos da UPDS. Sua situação é atualizada quando o Registro importa o próximo relatório.",
  "enab.pay.uncontrolled": "Sem controle",
  "enab.req.sent": "Enviada",
  "enab.req.sentText": "Sua solicitação já está no Registro.",
  "enab.req.available": "Disponível",
  "enab.req.availableText": "Escolha sua turma e suas disciplinas, revise seu plano e envie sua solicitação.",
  "enab.req.locked": "Bloqueada",
  "enab.req.lockedPay": "Escolha suas disciplinas e revise seu plano; você poderá enviar a solicitação quando seus pagamentos estiverem em dia.",
  "enab.req.lockedBoth": "Será liberada quando seu documento migratório estiver aprovado e seus pagamentos em dia.",

  // subject
  "subject.semester": "semestre {n}",

  // blocked
  "blocked.label": "Disciplinas bloqueadas por pré-requisitos",

  // tracker
  "tracker.label": "Etapas da sua rematrícula",
  "tracker.lockedTitle": "Você ainda não pode escolher sua turma",

  // extra
  "extra.pending": "Turma a definir",
  "extra.intro": "Não se preocupe: o Registro as inscreve e atribui a turma e o horário. Quando estiverem atribuídas, você verá o detalhe aqui.",
  "extra.recursadoTitle": "Disciplinas para refazer",
  "extra.pendingTitle": "Disciplinas pendentes",

  // groupCard
  "groupCard.seats": "**{free}** de {capacity} livres",
  "groupCard.noSeats": "Sem vagas",
  "groupCard.almostFull": "Quase cheia",
  "groupCard.seatsLabel": "Vagas ocupadas de {code}",

  // next
  "next.label": "O que vem agora",

  // paycard
  "paycard.label": "Situação dos seus pagamentos",
  "paycard.ring": "Valor pago",
  "paycard.installmentsLabel": "Parcelas pagas de {name}",
  "paycard.installmentsText": "{paid} de {total} parcelas",
  "paycard.reasons": "O que falta pagar",
  "paycard.goPay": "Ir ao portal de pagamentos",
  "paycard.newTab": " (abre em uma nova aba)",
  "paycard.note": "Pague em pagos.upds.edu.bo. Sua situação é atualizada quando o Registro importa o próximo relatório; portanto, se você pagou há pouco, pode demorar para aparecer.",

  // dl
  "dl.error": "Não foi possível baixar o comprovante. Tente novamente em alguns minutos.",

  // flow
  "flow.noteCancelledBy": "Você a cancelou",
  "flow.noteReviewed": "O Registro a revisou",
  "flow.until": "Até {date}",
  "flow.region": "Situação da sua solicitação",
  "flow.stepperLabel": "Situação da solicitação",

  // chips
  "chips.label": "Disciplinas do semestre",
  "chips.tipElective": "{where}. Disciplina eletiva; está incluída na sua turma.",
  "chips.tipRegular": "{where}. Está incluída na turma do seu semestre.",

  // sbar
  "sbar.request": "Solicitação {status}",
  "sbar.new": "Nova solicitação",

  // sum
  "sum.eyebrow": "Comprovante · informativo",
  "sum.title": "Custo estimado do semestre",
  "sum.aside": "Resumo de valores",
  "sum.feesTip": "Como a parcela é calculada",
  "sum.feesTipText": "Seu plano depende da sua média, de se você reprovou disciplinas e de quantas disciplinas escolhe. O total do semestre é {total}, em parcelas pagas em pagos.upds.edu.bo.",
  "sum.totalDue": "Total estimado",

  // rm
  "rm.groupTitle": "Semestre {n}: escolha sua turma",
  "rm.groupDesc": "Você cursa as disciplinas do semestre com esta turma.",
  "rm.noteRecursado": "As disciplinas reprovadas são cobradas em parcelas, conforme o plano que você vê no comprovante, e são pagas em pagos.upds.edu.bo.",
  "rm.notePending": "Não têm custo de repetição.",
  "rm.blockedTitle": "Disciplinas bloqueadas ({n})",
  "rm.blockedDesc": "Você ainda não pode cursá-las: falta aprovar os pré-requisitos.",
  "rm.sendError": "Não foi possível enviar sua solicitação.",
  "rm.sending": "Enviando sua solicitação ao Registro…",
  "rm.sendingNote": "Não feche esta tela. Sua solicitação fica salva quando o Registro a confirmar.",
  "rm.extraLine.recursado": "{name} (repetição)",
  "rm.extraLine.pendiente": "{name} (pendente)",
  "rm.confirmDesc": "Revise o que você vai enviar ao Registro.",
  "rm.back": "Voltar",
  "rm.window": "Aberta de {from} a {to}.",
  "rm.windowNone": "Não há rematrícula aberta agora.",
  "rm.loadError": "Não foi possível carregar a rematrícula.",
  "rm.loading": "Carregando rematrícula",
  "rm.cancelAsk": "Não vai mais se rematricular? Cancele sua solicitação e libere suas vagas.",
  "rm.cancelButton": "Cancelar solicitação",
  "rm.cancelError": "Não foi possível cancelar sua solicitação.",
  "rm.cancelPeriod": "Período",
  "rm.cancelConsequence": "Você libera suas vagas. Enquanto a rematrícula estiver aberta, pode enviar a solicitação novamente, se houver vaga.",

  // student-ux-pass (re-enrollment: money, next action, status, group choice)
  "money.paid.title": "Você já pagou",
  "money.paid.source": "Segundo o relatório de pagamentos · {updated}",
  "money.plan": "Plano no relatório de pagamentos",
  "money.planText": "{paid} de {total} parcelas · {paidAmount} de {totalAmount}",
  "money.due.title": "Falta pagar",
  "money.due.none": "Nada pendente segundo o último relatório.",
  "money.due.channel": "Todas as parcelas (mensalidade, disciplinas reprovadas, rodízio, carteirinha, uniforme…) são pagas em pagos.upds.edu.bo.",
  "money.estimate.fees": "{n} parcelas × {amount}",
  "money.estimate.note": "Estimativa do SIPAD segundo seu plano e suas disciplinas; a cobrança real é definida pelo Registro.",
  "money.channel.fees": "São pagas em pagos.upds.edu.bo",
  "money.collapsed": "Você já pagou {paid} · falta {due}",
  "next.observed.docs": "{message}Envie ou corrija seu documento migratório na etapa «Documento migratório». Quando o Registro o aprovar, ele conclui sua rematrícula.",
  "next.observed.pay": "{message}Pague o que está pendente em pagos.upds.edu.bo. Quando o pagamento aparecer no relatório, o Registro conclui sua rematrícula.",
  "enab.req.observed": "Com observação",
  "enab.req.observedText": "{label}: {message}",
  "enab.req.done": "Concluída",
  "enab.req.doneText": "O Registro concluiu sua rematrícula.",
  "tracker.showDetail": "Ver detalhes",
  "tracker.hideDetail": "Ocultar detalhes",
  "groupCard.extraName": "Turma especial",
  "groupCard.extra": "Turma especial; pergunte no Registro se ela é para você.",
  "sbar.total": "Custo estimado",
  "done.eyebrow": "Sua rematrícula",
  "done.group": "Sua turma: {group}",
  "done.subjects": "Suas disciplinas",
  "done.kind.regular": "Do semestre",
  "done.kind.recursado": "Repetição",
  "done.kind.pendiente": "Pendente",
  "done.unassigned": "Turma a definir",
  "done.schedule": "Ver meu horário",

  // mig
  "mig.file.pick": "Escolha um arquivo para enviar.",
  "mig.file.empty": "O arquivo está vazio.",
  "mig.file.tooBig": "O arquivo tem {size}; o máximo é {max}.",
  "mig.file.type": "Envie um PDF ou uma foto JPG, PNG ou WebP.",
  "mig.status.review": "Em análise: o Registro o analisa. Confira esta página: aqui você verá o resultado.",
  "mig.status.approvedExp": "Aprovado (vence em {date})",
  "mig.status.approved": "Aprovado",
  "mig.status.rejected": "Rejeitado: {reason}. Envie o documento novamente.",
  "mig.badge.en_revision": "Em análise",
  "mig.badge.aprobado": "Aprovado",
  "mig.badge.rechazado": "Rejeitado",
  "mig.alt.visto_fronterizo.title": "Cartão de vizinhança fronteiriça",
  "mig.alt.visto_fronterizo.description": "O visto fronteiriço que a migração lhe entregou.",
  "mig.alt.visto_fronterizo.label": "Cartão de vizinhança fronteiriça (visto fronteiriço)",
  "mig.alt.documento_mercosur.title": "Residência MERCOSUL",
  "mig.alt.documento_mercosur.description": "Seu documento de residência MERCOSUL vigente.",
  "mig.alt.documento_mercosur.label": "Residência MERCOSUL (documento MERCOSUL)",
  "mig.alt.constancia_tramite.title": "Folha de entrada do trâmite",
  "mig.alt.constancia_tramite.description": "O comprovante de que você iniciou o trâmite do visto fronteiriço ou da residência MERCOSUL.",
  "mig.alt.constancia_tramite.label": "Folha de entrada do trâmite (comprovante de início do trâmite de visto fronteiriço ou residência MERCOSUL)",
  "mig.fileKind.other": "Arquivo",
  "mig.drop.one": "Envie um único arquivo por vez.",

  // drop
  "drop.idle": "Arraste seu documento para cá ou toque para escolhê-lo",
  "drop.hint": "PDF, JPG, PNG ou WebP de até {max}. Que fique legível e completo.",
  "upl.browse": "Escolher arquivo",
  "upl.input": "Escolher o arquivo do documento",
  "upl.limitTitle": "Arquivo escolhido",
  "upl.limitDescription": "Remova-o se quiser escolher outro.",
  "upl.queued": "Pronto para enviar",
  "upl.uploading": "Enviando",
  "upl.success": "Enviado",
  "upl.error": "Não foi possível enviar",
  "upl.retry": "Tentar enviar {name} de novo",
  "upl.remove": "Remover {name}",
  "upl.progress": "Progresso do envio de {name}",

  // alt
  "alt.legend": "Qual documento você vai enviar?",

  // msc
  "msc.received": "Documento recebido",
  "msc.receivedText": "O Registro vai analisá-lo e você verá o resultado aqui. Quando o aprovar, o pagamento será liberado.",
  "msc.pickFirst": "Escolha primeiro qual documento você vai enviar.",
  "msc.pickFile": "Escolha o arquivo para continuar.",
  "msc.uploadError": "Não conseguimos enviar o arquivo. Tente novamente.",
  "msc.submit": "Enviar documento",
  "msc.title": "Seu documento migratório",
  "msc.lead": "Para enviar sua rematrícula, você precisa de um documento migratório aprovado pelo Registro. Basta **um só** destes três.",
  "msc.approved": "Seu documento migratório está aprovado: você já pode enviar sua rematrícula.",
  "msc.loadError": "Não conseguimos carregar seus documentos.",
  "msc.wait": "Aguarde a resposta do Registro para poder enviar outro documento.",

  // tl
  "tl.label": "Documentos enviados",
  "tl.viewFile": "Ver arquivo",
  "tl.retry": "Enviar novamente",

  // sched
  "sched.eyebrow": "Aulas e salas",
  "sched.lead": "Horário publicado da sua turma, das disciplinas que você refaz ou tem pendentes e dos seus cursos de verão e inverno.",
  "sched.loading": "Carregando horário",
  "sched.entryGroup": "Turma {code} · {activity}",
  "sched.view": "Visualização do horário",
  "sched.mode.today": "Hoje",
  "sched.mode.week": "Semana",
  "sched.mode.upcoming": "Próximo",
  "sched.upcomingDesc": "Este horário ainda não entrou em vigor; pode mudar até essa data.",
  "sched.emptyTitle": "Sem aulas para mostrar",
  "sched.unscheduledTitle": "Cursos intensivos sem horário publicado",
  "sched.unscheduledNote": "{term} · O horário ainda não foi publicado.",
  "sched.today": "Hoje · {day}",

  // day
  "day.done": "Finalizada",
  "day.before": "Suas aulas de hoje ainda não começaram.",
  "day.sub": "{code} · Turma {group} · {activity}",
  "day.classroom": "{name} (código {code}).",
  "day.classroomLabel": "Sala: {name}",
  "day.teacher": "Professor: {name}.",
  "day.teacherLabel": "Professor: {name}",
  "day.summary.one": "{n} aula · das {from} às {to}",
  "day.summary.other": "{n} aulas · das {from} às {to}",
  "day.now": "Agora {label}",

  // courses
  "courses.eyebrow": "Verão e inverno",
  "courses.lead": "Você pode se inscrever nos cursos das disciplinas que reprovou ou tem pendentes. É informativo: a cobrança não é feita pelo portal.",
  "courses.loadError": "Não foi possível carregar os cursos de verão e inverno.",
  "courses.loading": "Carregando cursos",
  "courses.enrolledOk": "Você foi inscrito no curso.",
  "courses.cancelled": "Você cancelou sua inscrição.",
  "courses.changeError": "Não foi possível atualizar sua inscrição.",
  "courses.mine": "Minhas inscrições",
  "courses.mineCount": "{n} inscrições",
  "courses.noneTitle": "Sem inscrições",
  "courses.noneText": "Você não está inscrito em nenhum curso intensivo.",
  "courses.available": "Cursos disponíveis para você",
  "courses.availableCount": "{n} cursos",
  "courses.availableNote": "Aparecem apenas disciplinas que você reprovou ou tem pendentes (retiradas).",
  "courses.noAvailTitle": "Sem cursos disponíveis",
  "courses.noAvailText": "Por enquanto não há cursos abertos para as suas disciplinas.",
  "courses.confirm.subject": "Disciplina",
  "courses.confirm.term": "Período",
  "courses.confirm.price": "Preço",
  "courses.enrollTitle": "Inscrever-me no curso",
  "courses.enroll": "Inscrever-me",
  "courses.enrollConsequence": "O preço é informativo e estimado: diminui se mais estudantes se inscreverem e fica fixo quando o Registro encerra a inscrição. Não é cobrado por aqui.",
  "courses.cancelTitle": "Cancelar inscrição",
  "courses.cancelConsequence": "Você libera sua vaga. Enquanto a inscrição estiver aberta, pode se inscrever novamente se houver vaga.",

  // cc
  "cc.full": "As vagas se esgotaram. Enquanto a inscrição estiver aberta, você pode voltar se uma for liberada.",
  "cc.scheduled": "A inscrição abre em {date}.",
  "cc.expired": "A inscrição encerrou em {date}.",
  "cc.closed": "O Registro encerrou este curso.",
  "cc.priceEstimate": "É um preço estimado: diminui com mais inscritos e é fixado quando o Registro encerra a inscrição. Não é cobrado pelo portal.",
  "cc.priceFinal": "É o preço fixo: o Registro já encerrou a inscrição. Não é cobrado pelo portal.",
  "cc.teacher": "Professor: ",
  "cc.priceTip": "Como o preço é calculado",
  "cc.enrollFrom": "Inscrição de ",
  "cc.to": " a ",
  "cc.hours": "Carga horária: ",
  "cc.seatsLabel": "Vagas livres",
  "cc.seatsOf": "de {n}",
  "cc.few": "Restam poucas",
  "cc.noSeats": "Sem vagas",
  "cc.notOpen": "Inscrição não aberta",

  // seats
  "seats.one": "1 vaga livre",
  "seats.other": "{n} vagas livres",
  "seats.valueText": "{value} de {max} vagas livres",

  // dlg
  "dlg.review": "Revise o resumo antes de continuar.",
  "dlg.cancel": "Cancelar",

  // reenrollment-payment-plans
  "choice.atLeastOne": "Escolha pelo menos uma disciplina para o seu semestre.",
  "choice.title": "Escolha as disciplinas que você vai cursar",
  "choice.desc": "Todas vêm marcadas. Desmarque as que você não vai cursar e seu plano de pagamentos é atualizado com a sua escolha.",
  "choice.descLocked": "Estas são as disciplinas da sua solicitação. Não podem ser alteradas enquanto o Registro a analisa.",
  "choice.regularGroup": "Disciplinas do semestre {n}",
  "choice.count": "{chosen} de {offered} escolhidas",
  "choice.pendingCount": "Incluídas automaticamente: {count}",
  "choice.withGroup": "Vai com a sua turma",
  "choice.pendingIncluded": "Incluída automaticamente",
  "choice.noneOffered": "Não há disciplinas para escolher neste semestre.",
  "receipt.download": "Baixar comprovante",
  "receipt.downloading": "Preparando o PDF…",
  "receipt.downloaded": "Comprovante baixado",
  "receipt.header": "SIPAD",
  "receipt.student": "Estudante",
  "receipt.document": "Documento",
  "receipt.semester": "Semestre",
  "receipt.subjects": "Disciplinas ({count})",
  "receipt.kind.regular": "Regular",
  "receipt.kind.recursado": "Repetição",
  "receipt.kind.pendiente": "Pendente",
  "receipt.plans": "Plano de pagamentos",
  "receipt.planLine": "{n} parcelas × {amount}",
  "receipt.reprobadas.one": "Reprovadas · {count} disciplina",
  "receipt.reprobadas.other": "Reprovadas · {count} disciplinas",
  "receipt.noPlan": "Seu plano aparece quando você escolhe suas disciplinas.",
  "receipt.payAt": "Todas as parcelas são pagas em pagos.upds.edu.bo",
  "receipt.payHow": "Você pode pagar tudo de uma vez ou parcela por parcela.",
  "plan.fundador": "Bolsa Fundador (50%)",
  "plan.desafio": "Bolsa Desafio (20%)",
  "plan.sin_beca": "Plano sem bolsa",
  "plan.diferenciado_20": "Plano diferenciado 20%",
  "plan.diferenciado_50": "Plano diferenciado 50%",
  "plan.review.title": "Plano diferenciado: o Registro irá revisá-lo antes de realizar a matrícula",
  "plan.review.detail": "{counted} de {total} disciplinas do semestre ({percent}%)",
  "money.estimate.plan": "Seu plano: {label}",
  "money.estimate.reprobadas": "Reprovadas ({count}): {n} parcelas × {amount}",
  "money.plans.title": "Seu plano de pagamentos",
  "money.plans.line": "{n} parcelas × {cuota} = {total}",
  "money.plans.reprobadas": "Disciplinas reprovadas ({count})",
  "money.plans.payNote": "Você pode pagar todas as suas parcelas de uma vez ou ir pagando parcela por parcela, mês a mês.",
  "money.plans.updating": "Atualizando seu plano…",
  "money.plans.error": "Não foi possível calcular seu plano.",
  "money.due.sourceReport": "Segundo o relatório de pagamentos: a parcela 1 de cada plano do período e as parcelas vencidas de períodos anteriores.",
  "money.due.sourceComputed": "Calculado pelo SIPAD com seu plano e suas disciplinas: a parcela 1 do plano do semestre e a parcela 1 das reprovadas. É confirmado quando o Registro importar o relatório de pagamentos.",
  "money.due.lines": "Detalhe do que falta pagar",
  "paycard.planPaid": "Paga",
  "paycard.planPending": "Pendente",
  "lock.badge": "Somente leitura",
  "lock.title": "Sua solicitação está em análise: você não pode mudar a turma nem as disciplinas",
  "lock.body": "O Registro está analisando sua solicitação, por isso a turma e as disciplinas que você escolheu ficam bloqueadas.",
  "lock.how": "Se precisar mudar algo, cancele sua solicitação e envie uma nova com a turma e as disciplinas que quiser.",
  "confirm.plan": "Plano de pagamentos",
} satisfies Record<keyof typeof es, string>
