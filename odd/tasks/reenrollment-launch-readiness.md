# Re-enrollment launch readiness

Close the nine gaps found in the virtual re-enrollment flow before launch, plus prerequisites (correlatividades).
Branch `feat/reenrollment-launch-readiness` from `origin/master` 89091d8. Engram mirror: `odd/reenrollment-launch-readiness/tasks`.

## Specs

- **S1 · Only ready groups (points 1 and 7).** User decision: "Estricto (recomendado)": "No se abre la ventana sin
  grupos con cupo; el estudiante solo ve grupos con cupo definido y horario publicado."
  A group is *ready* for a window when it is active, its `academic_period` is the window's `term_code`, its
  `expected_size` is set, and the schedule publication of its program for that term (in force today, else the next
  one to take effect) has at least one block whose `source_group_id` is the group.
  - The student view lists only ready groups; submitting with a group that is not ready answers 422
    `El grupo {code} todavía no está habilitado para la rematrícula`.
  - Creating a window for a term without any ready group answers 409
    `No hay grupos listos para {term}: cada grupo necesita cupo y horario publicado`.
  - The admin sees, per window, the groups of the term that are not ready and why (`Sin cupo definido`,
    `Sin horario publicado`, `Inactivo`), and the elective slots of that term without an assigned subject (S8).
- **S2 · Schedule clashes block the submission (point 2).** User decision: "Bloquear el envío (recomendado)": "El
  estudiante no puede enviar hasta elegir grupos sin choque."
  The student's blocks are the published blocks of the main group for the regular subjects, and of each chosen
  group for its recursado/pending subject (the same selection as "Mi horario"). Two blocks clash when they share
  the weekday and `start < other.end and other.start < end`. Submitting with a clash answers 422
  `Choque de horario: {A} ({grupo A}) y {B} ({grupo B}) el {día} de {hh:mm} a {hh:mm}` (the first clash, the
  overlapping interval). The student view returns each offered group's blocks so the page shows the clash and
  disables sending before the request is made.
- **S3 · Payment control from the payment-portal report (point 3).** User: "vamos a usar una metodologia similar a
  la que ya hicimos en otro sistema, como el de gestion de eventos para poder importar un reporte de plantillas de
  pago donde se detalla el estado de las cuotas pagadas de los estudiantes." Rule: "Sin deudas anteriores + cuota
  1": "Al día con la gestión anterior y con la cuota 1 de la nueva pagada." Identification: "Por plantilla y estado
  (recomendado)": "En cada ventana el admin indica la plantilla de la gestión nueva y las de gestiones anteriores.
  Deuda = una cuota VENCIDO de una plantilla anterior. Cuota 1 = alguna cuota PAGADO de la plantilla nueva. Una cuota
  ANULADO queda para revisión manual."
  - Report format (as congresos-upds `PagoPortalReporteLector`): XLSX, first sheet, row 1 header, one row per cuota,
    columns by exact name `Plantilla`, `Documento de Identidad`, `Monto`, `Código Cuota`, `Estado Pago Nombre`
    (`PAGADO`, `PENDIENTE`, `ANULADO`, `VENCIDO`), `Fecha Pago` (`dd/MM/yyyy hh:mm:ss a. m.`/`p. m.`, Bolivia time,
    required only for PAGADO); other columns ignored. Missing column: `Al reporte le falta la columna «X»`.
  - Import is all-or-nothing (any invalid row refuses the whole file with row-numbered reasons, at most 200),
    idempotent by `Código Cuota`, and never reverts a payment: a cuota once seen PAGADO stays paid; a later other
    state is recorded as the last reported state and listed as an alert. Each import is logged with its counts.
  - Documents match students by normalized document (uppercase, only letters and digits).
  - Per window the admin sets the new-term plantilla and the previous-term plantillas.
  - Payment status of a request: `al_dia` when a cuota of the new plantilla was ever PAGADO and no cuota of a
    previous plantilla is VENCIDO and never paid; otherwise the reasons (`Cuota 1 de {plantilla} sin pagar`,
    `{n} cuota(s) vencida(s) en {plantilla}`); ANULADO never-paid cuotas are shown as `Revisión manual` and neither
    pay nor block.
  - Marking a request `realizada` is refused with 409 `No se puede completar: {motivos}` when the status is not
    `al_dia`, and with 409 `Configurá la plantilla de pago de la ventana antes de completar rematrículas` when the
    window has no new-term plantilla. The inbox and the request detail show the payment status and the last import
    time; the student sees their payment status with the last import time.
- **S4 · The student can cancel (point 4).** While the window is open and the request is `pendiente` or `observada`,
  the student can cancel it: status `anulada`, places released. Cancelling otherwise answers 409
  `Solo podés anular una solicitud pendiente u observada mientras la rematrícula está abierta`. A cancelled request
  can be sent again (it becomes `pendiente`). The inbox filters and counts `anulada`.
- **S5 · Server PDF receipt (point 5).** "El comprobante se generará como PDF en el servidor con reportlab". The student
  downloads the PDF of their own request (same content as today's printed receipt: title, term, name, CI, semester,
  group, cuota lines, recursado lines, total, status, sent date, notes "Montos informativos" / "se paga en caja");
  the admin downloads it from the request detail. No request: 404.
- **S6 · Portal notice only (point 6).** User: "solo aviso en el portal de momento." When the current request is
  `observada` or `realizada`, the student home shows a notice (observed: reason and message; done: that it was
  completed and "Mi horario" is available). It can be dismissed and comes back only when the request changes again.
  No email or WhatsApp.
- **S8 · Electives fixed by the admin (point 8).** User decision: "El admin la fija": "Cada gestión tiene una sola
  electiva por espacio, y el estudiante la ve asignada." Per window the admin assigns one subject to each elective
  slot of the curriculum. The student's regular list shows the assigned subject (code and name) for that slot; its
  blocks count for S2 and "Mi horario". An unassigned slot keeps today's behavior and is listed in S1's readiness.
- **S9 · Excel export (point 9).** "La Administración tendrá un Excel de solicitudes con los filtros de la bandeja."
  One row per request with the inbox filters applied: CI, name, foreign, semester, group, shift, status, scholarship,
  recursado subjects, pending subjects, payment status, sent, handled, observation.
- **S10 · Prerequisites (correlatividades).** User: "Sí, te paso la tabla" then "Después": build the load and the
  rule now; the official table comes later. Per curriculum plan the admin imports a table (CSV or XLSX, columns
  `Materia` and `Requisito`, subject codes; preview then apply, all-or-nothing, replaces the plan's set). A subject
  whose prerequisites are not all approved is not offered: it is listed as blocked with the missing codes, and
  choosing it answers 422 `{code} requiere aprobar {codes}`. Without loaded prerequisites nothing changes.
- **S11 · Docs.** `docs/procesos/gestion-estudiantil.md` describes the new steps (readiness, payment import,
  electives, prerequisites, cancel, PDF, export, notices).

- **S12 · One subject per elective slot (assumption, L9).** In one window and plan, a subject already fixed to an
  elective slot cannot fill another: 422 «La materia X ya está asignada a Electiva Y en esta ventana». Other windows unaffected.
- **S13 · No prerequisite cycles (assumption, L9).** A row that closes a cycle is a row error «Fila N: crea un ciclo de
  requisitos: A → B → A»; the import stays all-or-nothing.
- **S14 · No silent clearing (assumption, L9).** A prerequisite file with only the header (or only empty rows) is refused
  with «El archivo no tiene filas de prerrequisitos»; the current set is kept.

## Tasks

- T1 · S1, S4 · worker · readiness of groups and windows, student cancel (`anulada`) · commit: e424f31
- T2 · S2 · worker · clash check and clash preview · commit: b86db71
- T3 · S8, S10 · worker · window electives and curriculum prerequisites · commit: 5a56ec2
- T4 · S3 · worker · payment-portal import and completion gate · commit: aaaa260
- T5 · S5, S6, S9 · worker · PDF receipt, portal notice, Excel export · commit: a5c8bbd
- T6 · S11 · inline · process docs and final full suite · commit: e6a99d4
- T7 · S1-S11 · inline · integrate master 7b3bc3d, single Alembic head, Postgres race tests · commit: (see log L8)
- T8 · S12-S14 · inline · close the three open rules (elective duplicate, prerequisite cycles, header-only file) · commit: fc4d61b (chain: f6e9649)

## Log

- L1: "ok me gustaria poder resolver los 9 puntos que acabas de identificar antes de realizar el lanzamiento."
- L2 (decisions, round 1): points 1 and 7 "Estricto (recomendado)"; point 2 "Bloquear el envío (recomendado)"; point
  3 "vamos a usar una metodologia similar a la que ya hicimos en otro sistema, como el de gestion de eventos para
  poder importar un reporte de plantillas de pago donde se detalla el estado de las cuotas pagadas de los
  estudiantes."; point 6 "solo aviso en el portal de momento.". Points 4, 5, 9 announced defaults, not objected.
- L3 (decisions, round 2): event system location "revisa en engram" (congresos-upds pago-previo-portal-upds); rule
  "Sin deudas anteriores + cuota 1"; electives "El admin la fija"; prerequisites "Sí, te paso la tabla".
- L4: reading congresos-upds importer and the plantillas structure doc authorized ("Sí, ambos"); prerequisites table
  "Después"; identification "Por plantilla y estado (recomendado)".
- L5 (T3 evidence): T3 tests were written after the code; RED was shown by running them against a base copy (collection
  errors). Open, not specified: same subject in two elective slots, prerequisite cycles, header-only file clears the set.
- L6 (close): full backend suite 1832 passed, 66 skipped; Postgres-only tests skipped locally; frontend tsc has ~774 pre-existing errors (not a gate).
- L7 (2026-12-04, user): "ok corrije eso por favor porque luego tenemos que probar todo y que funcione sin romperse"
- L8 (T7, integration with production master 7b3bc3d): merged origin/master (clean). Alembic fork: a3c5e7f9b1d4 and
  production's d1f3a5c7e9b2 both revised c8d0e2f4a6b9 (RED: test_the_payment_revision_is_the_single_head failed with two
  heads); repointed a3c5e7f9b1d4 to d1f3a5c7e9b2 (GREEN). Postgres-only race tests were stale (group not ready since T1);
  seed now reuses `_ready`. Evidence: backend full suite with all *_TEST_POSTGRES_URL on postgres:16-alpine 1980 passed,
  2 failed (fixed, re-run 2 passed); frontend tsc 0 errors, build, lint, all test:* scripts green; Playwright 81 passed,
  1 failed (chat unread badge) which fails identically on pristine origin/master (pre-existing). L6's "~774 tsc errors"
  were a stale symlinked node_modules (missing @base-ui/react), not code.
- L9 (2026-12-04, user): "cierra primero las tres reglas pendientes". Rules were never specified; chose the conservative
  behavior (refuse with a clear message, change nothing) and recorded them as S12-S14.
- L10 (T8): RED 4 tests (elective duplicate 422, cycle row error, header-only refused) -> GREEN; elective/prerequisite
  suites 34 passed; full backend 1949 passed, 68 skipped (SQLite); browser check on qa-local shows the three messages.
  User: "ok cuando termine haz el push y los PRs". Delivery: Feature Branch Chain (as #220/#226), branches rebuilt
  linear on origin/master 7b3bc3d without the merge commit; head tree identical to the tested branch.
  tracker feat/reenroll-launch-tracker (this doc) <- 01-ready-cancel (T1 + migration repoint + Postgres race fixture)
  <- 02-clashes (T2) <- 03-electives-prereqs (T3) <- 04-payments (T4) <- 05-receipts-export (T5, T6) <- 06-rules (T8).
  size:exception for 01, 03, 04, 05: each is one behavior with its migration and tests (about half the lines are tests).
