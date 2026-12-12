# Winter/summer courses: class schedule, enrollment tickets, payment from the report, minimum enrollment

Intensive (INV/VER) courses get class dates and a weekly schedule, each student enrollment becomes a ticket Registro completes once the imported payment report shows the course paid, the student only sees current courses, and a course under its minimum enrollment is flagged for Registro to decide.
Branch `feat/intensive-tickets` from master 3866e3b (production). Delivery: work-unit commits; PRs, merge and deploy only when the user asks. This feature NEEDS an Alembic migration: the routine deployer refuses migrations, so production rollout uses the supervised migration path with the user. Runner: backend `python -m pytest` from `backend/` (venv /home/pedro/projects/planilla-docuentes/planilla-docentes-upds/backend/venv); frontend `npm run test:*`, `npx tsc -b`, `npm run lint`, `npm run build`, `npx playwright test`. Engram mirror: `odd/intensive-tickets/tasks`.

## Specs

- **S1 · Class dates and weekly schedule.** "No tiene fechas ni horario de clases. Solo maneja la ventana de inscripción." User
  decision: «Fechas + horario semanal». A course has `classes_start_on` ≤ `classes_end_on` (on or after the enrollment start)
  and one or more weekly blocks (weekday Mon–Sat, start < end time, optional classroom from the existing classrooms catalog;
  blocks of the same course must not overlap). Staff set them when creating/editing the course; students see them on the
  course card and, once their enrollment is `realizada`, in «Mi horario» on the days within the class dates.
- **S2 · Only current courses.** "Muestra cursos abiertos de cualquier periodo. Si quedara abierto uno de verano viejo, el
  estudiante también lo vería." Students are offered only courses with status `open` whose enrollment window has not ended
  (`enrollment_ends_on` ≥ today, Bolivia time; upcoming ones shown as «Inscripción desde …»), plus every course they are
  enrolled in (until its classes end).
- **S3 · Minimum enrollment.** "No avisa si el curso no llega a un mínimo de inscritos." User decisions: minimum «Por curso»
  (field `min_enrolled`, default 5, ≥ 1) and «Registro decide». Staff and students see «N de mínimo M» and «Aún no alcanza el
  mínimo» while open. Closing a course below its minimum requires an explicit decision: `confirm` (the course runs; price is the
  computed price, i.e. the max when few) or `cancel` (status `cancelled`, every enrollment becomes `anulada` with reason «Curso
  cancelado por no alcanzar el mínimo», students see it). Closing at or above the minimum needs no decision.
- **S4 · Enrollment tickets like re-enrollment.** "el personal de registro de igual manera debe de realizar el ticket de la
  solicitud de inscripcion a los cursos y demas." An enrollment is a ticket with status `pendiente` → `realizada` | `observada`
  (reason documentos/pago_pendiente/otro + message) | `anulada` (student cancel while enrollment is open, or course cancelled);
  `reopen` back to pendiente; assignee (take/assign to staff); event history (submitted, cancelled, completed, observed,
  reopened, assigned, note) with actor and time. Pendiente and observada hold a seat and count for the price; anulada does not.
  Staff can `realizar` only when the course is closed (price final) and the enrollment is paid (S5); otherwise 409 with a clear
  message. Students see their ticket status and the observation message.
- **S5 · Payment from the imported report.** "la logica de pago a los cursos de invierno y verano funciona de la misma forma que
  la rematricula … el personal adminsitrativo sube el reporte de las palntillas de pago para actualizar el estado de apgo de los
  estudiantes a los cursos". User decisions: «Al cerrar, precio final»; plantilla «Registro la indica»; «Un solo pago». Each
  course has `payment_plantilla` (exact plantilla name in the payment portal, compared like the existing reports: trimmed,
  case-insensitive). From the existing imported report (payment_portal_installments, same import Registro already uploads), an
  enrollment is `pagado` when the student (normalized document) has a cuota of that plantilla that was ever paid; otherwise
  `pendiente` with «Te falta pagar {final_price} Bs» once the course is closed (before closing: «Paga cuando Registro cierre la
  inscripción; precio provisorio {price} Bs»). Without a plantilla set or without any import: «sin control de pagos» (staff
  cannot realizar). Every cuota is paid at https://pagos.upds.edu.bo/ (same note as re-enrollment). The student's courses page
  and Home show what is due; staff see the payment state per ticket.
- **S6 · Staff views.** Staff manage it from the existing intensive courses page: the course dialog gets classes dates, weekly
  blocks, minimum and plantilla; the course sheet shows enrolled tickets (student, status, payment, assignee) with actions
  (realizar, observar, reabrir, asignar, nota) in the same style as the re-enrollment ticket sheet, the min-enrollment state
  and the close flow with the S3 decision; a list of all enrollment tickets across courses with filters (period, course,
  status, payment) is available.

## Tasks

- T1 · S1-S5 (server) · migration + models + services + API, tests · worker · commit —
- T2 · S1, S3, S4, S6 (staff UI) · intensive courses page, course dialog/sheet, tickets list · worker · commit —
- T3 · S1-S5 (student UI) · courses page, ticket status, payment due, Mi horario, Home · worker · commit —
- T4 · all · verify on the local simulation (migration applied to a throwaway copy) · verify · —

## API contract (T1 provides, T2/T3 consume; keep existing fields)

- Course payload (admin and student) adds: `classes_start_on`, `classes_end_on`, `blocks: [{id, weekday (1=Mon..6=Sat), start_time
  "HH:MM", end_time "HH:MM", classroom: {id, code, name}|null}]`, `min_enrolled`, `below_minimum` (bool), `payment_plantilla`
  (admin only), `status: open|closed|cancelled`, `cancel_reason`.
- Admin create/update body adds `classes_start_on`, `classes_end_on`, `blocks: [{weekday, start_time, end_time, classroom_id?}]`,
  `min_enrolled`, `payment_plantilla`. `POST /api/admin/intensive-courses/{id}/close` body `{decision?: "confirm"|"cancel"}`:
  required when below minimum (422 «El curso no alcanzó el mínimo de inscritos: elige confirmarlo o cancelarlo»).
- Tickets: `GET /api/admin/intensive-courses/enrollments?term_code&course_id&status&payment&page` and
  `GET /api/admin/intensive-courses/{id}/enrollments` → rows `{id, course: {id, term_code, subject}, student: {id, full_name,
  document_number}, status, observation: {reason, message}|null, payment: {status: pagado|pendiente|sin_control, amount,
  plantilla}, assignee: {id, full_name}|null, enrolled_at, handled_at}`; `GET …/enrollments/{id}` adds `events: [...]`;
  `POST …/enrollments/{id}/complete`, `/observe` `{reason, message}`, `/reopen`, `PUT …/assignee` `{user_id|null}`, `POST …/notes`
  `{message}`.
- Student: `GET /api/student-portal/intensive-courses` → `{courses: [...offered], enrollments: [{...course, enrollment: {id,
  status, observation, payment: {status, amount}, enrolled_at}}]}`; enroll/cancel unchanged paths; `GET
  /api/student-portal/schedule` includes realizada course blocks within class dates (marked with the existing `source: "intensivo"`).

## Log

- L1 (user, verbatim): "ok entonces necesito que me ayudes a resolver lo siguiente: - No tiene fechas ni horario de clases. Solo
  maneja la ventana de inscripción. - No está conectado con los pagos. El curso no aparece en el plan de pagos ni en «te falta
  pagar». Se supone que se cobra por el portal de pagos con su propia plantilla. - Muestra cursos abiertos de cualquier periodo.
  Si quedara abierto uno de verano viejo, el estudiante también lo vería. Por eso es importante cerrarlos. - No avisa si el curso
  no llega a un mínimo de inscritos. El precio simplemente se queda en 1.600. la logica de pago a los cursos de invierno y verano
  funciona de la misma forma que la rematricula, el personal de registro de igual manera debe de realizar el ticket de la
  solicitud de inscripcion a los cursos y demas. tambien el personal adminsitrativo sube el reporte de las palntillas de pago
  para actualizar el estado de apgo de los estudiantes a los cursos"
- L2 (decisions): schedule «Fechas + horario semanal»; payment «Al cerrar, precio final»; plantilla «Registro la indica»;
  minimum «Registro decide»; minimum «Por curso»; payment «Un solo pago».
- L3 (parent): default minimum 5; existing enrollments become `pendiente` tickets in the migration; existing courses get NULL
  class dates/plantilla (staff fill them; courses without class dates show «Fechas por definir»).
- L4 (T1 contract additions, binding for T2/T3): schedule keeps `source: "intensivo"`. Admin ticket lists return `{items, total,
  page, page_size}`; `GET /api/admin/intensive-courses/enrollments` also takes `search`, `assignee` (me|none|id), `page_size`; the
  per-course list returns all rows in the same shape. complete/observe/reopen/assignee return the ticket detail (row + events);
  notes returns the event (201). `GET /api/admin/intensive-courses/staff` lists staff. Observe reason ∈ documentos|pago_pendiente|
  otro; course-cancelled enrollments are anulada with observation `{reason: "curso_cancelado", label, message}`. Payment object
  `{status, amount, plantilla (admin only), label (Spanish sentence; pt-BR on student routes), url "https://pagos.upds.edu.bo/"}`.
  Student `enrollments`: non-anulada tickets plus anulada ones only when the course was cancelled; rows keep top-level
  `enrolled_at` and add an `enrollment` sub-object. Class dates and blocks are optional (legacy courses); `below_minimum` is true
  only while status=open.
