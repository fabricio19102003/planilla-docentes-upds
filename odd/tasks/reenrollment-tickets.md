# Re-enrollment as tickets: clear student flow, Registro board and metrics

Make the student always know where their re-enrollment stands, and let Registro manage requests as tickets (board, assignee, notes, history) with period metrics.
Branch `feat/reenrollment-tickets` stacked on `feat/payment-plantillas-by-period` (77de81d, unpushed). Delivery: ask-on-risk (forecast > 400 lines). Runner: backend pytest, frontend `node --test` scripts + tsc/lint/build. Engram mirror: `odd/reenrollment-tickets/tasks`.

## Specs

- **S1 · Submit confirmation (bug).** "al momento de enviar la solicitud de rematricula no aparece ni un mensaje ni nada como
  para que el usuario sepa que su solicitud ya fue enviada y que debe de esperar a obtener una respuesta". Cause: the form is
  keyed by `request.submitted_at`, so the refetch after a successful submit remounts it and drops `submit.isSuccess`. After
  sending (or saving changes) the student sees a confirmation that survives the refetch, says the request reached Registro and
  what happens next (wait for Registro's review; they will see the result on this page), and it is announced to screen readers.
- **S2 · Student flow always clear.** "revises la UX del portal de estudiante y como podemos mejorar el flujo de rematricula para
  que sea claro todo para el usuario e intuitivo todo lo que esta ocurriendo para que el usuario sepa en todo momento". The page
  states, at the top, the current situation and the one next action for each case: no window / window closed, not sent yet,
  pending (Registro reviewing; payment status and what to pay if blocked), observed (reason + message + "fix and resend"),
  completed, cancelled. Before sending, a confirmation dialog summarizes the choice (semester, group, extra subjects, total) so
  the student knows what they are sending. Home page CTA and stepper stay consistent with these states.
- **S3 · Tickets: assignee.** "quiero que se gestione como tickets comprendes? estilo JIRA" — user chose «Tablero + responsable»:
  each request has an optional responsible staff member. Staff can take a ticket ("Tomar"), assign it to another active staff
  user, or unassign; the inbox and board filter by assignee (me / unassigned / any user). Every change is logged.
- **S4 · Tickets: internal notes and history.** The request detail shows a chronological history: sent / resent by the student,
  cancelled by the student, completed, observed (reason + message), reopened, assigned / unassigned, internal notes. Staff can add
  internal notes (not visible to the student). Existing requests get their history backfilled from `submitted_at` and
  `handled_at`.
- **S5 · Board.** Registro can switch the inbox between a board and the current table. The board has one column per status
  (Pendiente, Observada, Realizada, Anulada) with its count; each card shows request number, student, semester, payment badge,
  foreign/recursado badges and assignee. Moving a card applies the existing rules: to Realizada = complete (same payment and
  migration guards, blocked moves show the reason), to Observada = opens the observation form, back to Pendiente = reopen;
  Anulada only by the student. Columns load in pages ("Ver más"). The same filters (semester, foreign, search, assignee) apply.
- **S6 · Metrics.** "temer metricas de como va la rematricula del periodo correspondiente": for the selected window, totals by
  status, pending by payment status (al día / bloqueado / sin controlar), unassigned pending, per-assignee open load, completed
  per day, median time from submit to handling, and requests by semester and status.
- **S7 · Docs.** `docs/procesos/gestion-estudiantil.md` describes the board, assignee, notes, history and metrics.

## Tasks

- T1 · S1-S2 · delegated (parallel unit, disjoint surface: student pages/components) · commit: 23bac89 ✓
- T2 · S3-S6 · delegated (parallel unit, disjoint surface: backend + Registro page/components) · commits: 0ca477d, 354e4d6 ✓
- T3 · S7 + seam check + verifier fixes + browser QA on qa-local · inline · commit: 0cccb60 ✓

## Log

- L1 (2026-12-07, user): "por ejemplo e simulado el ser un estudiante que desea hacer su rematricula, pero por ejemplo al momento de enviar la solicitud de rematricula no aparece ni un mensaje ni nada como para que el usuario sepa que su solicitud ya fue enviada y que debe de esperar a obtener una respuesta. tambien quiero que revises la UX del portal de estudiante y como podemos mejorar el flujo de rematricula para que sea claro todo para el usuario e intuitivo todo lo que esta ocurriendo para que el usuario sepa en todo momento. de igual manera quiero que mejores bastante la UI/UX del apartado de rematricula para el personal de registro, quiero que se gestione como tickets comprendes? estilo JIRA, y temer metricas de como va la rematricula del periodo correspondiente."
- L2 (2026-12-07, user answer): scope «Tablero + responsable» (board by status, metrics, history, plus assignee "Tomar ticket" and internal notes; needs a migration).
- L3 (evidence): S1 root cause `frontend/src/pages/student/StudentReenrollmentPage.tsx` — `<Form key={request?.submitted_at}>` remounts on refetch; success Alert lives inside Form. Statuses `pendiente/realizada/observada/anulada`; only staff trace today is `handled_by/handled_at`; no per-request history. UI kit: base-ui toast, recharts 3.8, @dnd-kit/react 0.5.
- L4 (T1/T2 evidence): student writer RED->GREEN (23 editorial tests); tickets writer did not observe RED (wrote code first) — tests GREEN. Migration a3c5e7f9b1d2 (assigned_to_id, reenrollment_request_events + backfill). Seam check: full backend suite (SQLite) 2004 passed, 68 skipped; frontend tsc 0, eslint clean, every test:* script passes, vite build OK. Removed the superseded single-head test of e7a9c1d3f5b8.
- L5 (independent verifier, high-risk items 1 migration + 2 authorization): no blockers; S1-S6 PASS. Fixed findings: non-ASCII digit assignee -> 500 (probe added, RED observed, now 422), N+1 student load in metrics (contains_eager), median hint wording, Anulada drop lost its reason (column now droppable, dropAction refuses), sent notice stale after Registro acts (shown only while pendiente).
- L6 (browser QA, qa-local copy migrated to a3c5e7f9b1d2 on PostgreSQL; backfill 4 submitted + 1 completed): student — next-action panel, confirm dialog with summary, «Solicitud enviada…» visible after the refetch, panel «Registro está revisando…»; Registro — metrics, board, Tomar, internal note and history, Marcar como realizada; student then sees «Tu rematrícula fue realizada…», never the internal note; no horizontal overflow at 390px; 0 console/API errors. Drag: blocked payment -> Realizada refused with «Cuota 1 de MED Beca DESAFIO sin pagar», -> Anulada refused with reason, -> Observada opens the observe form. UX fix from QA: board was below four setup cards -> tabs «Solicitudes» / «Configuración del período», columns share width. Related backend suites 248 passed.
