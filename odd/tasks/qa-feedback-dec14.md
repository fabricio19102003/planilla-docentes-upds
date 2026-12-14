# QA feedback 2026-12-14: tickets, filters, main group change, student modals and messages, intensive sheet, documents design

Fixes and improvements from the user's QA of re-enrollment and intensive courses on the local simulation.
Branch `feat/qa-feedback-dec14` from master 9567db7 (production). Delivery: work-unit commits; PR, merge and deploy only when the user asks. No migration (the re-enrollment event kind has a DB check constraint: record new event types with an existing kind plus `details.type`). Runner: backend `python -m pytest` from `backend/` (venv /home/pedro/projects/planilla-docuentes/planilla-docentes-upds/backend/venv); frontend `npm run test:*`, `npx tsc -b`, `npm run lint`, `npm run build`, `npx playwright test`.

## Specs

- **S1 · Tickets scroll inside their container.** "para la seccion de los tickets en el panel del personal de registro, necesito que en vez
  de que hagan scroll en la pagina como tal, quiero que hagan scroll solo en el componente donde se van almacenando los tickets comprendes?".
  In the staff re-enrollment «Solicitudes» (table and board) the page header, filters and metrics stay in place and only the tickets
  container scrolls (table body with a sticky header; each board column scrolls on its own), sized to the viewport; works at desktop and
  degrades sensibly on mobile (no nested scroll traps; keyboard focus scrolls into view). Same for the intensive courses «Solicitudes» list.
- **S2 · Design proposals for student documents.** "Necesito mejorar la UI/UX de la seccion "Documentos subidos por estudiantes". para ello
  quiero que me hagas 2 propuestas diferentes en canvas." Two clearly different artboards for the staff page MigrationDocumentsPage
  (design/student-documents-review/), not implemented until the user chooses.
- **S3 · Nicer confirmation modals (student portal).** "para el modal de confirmacion que aparece en el portal de estudiante me gustaria que
  se viera mas bonito y agradable visaulmente por favor." User decision «Todos»: every confirmation dialog of the student portal (send /
  cancel re-enrollment, enroll / cancel intensive course, and any other) shares one redesigned, friendly dialog: icon with tone, clear
  title, summary of what will happen, primary/secondary actions, smooth enter/exit (reduced motion), mobile bottom-sheet style, es/pt-BR.
- **S4 · Intensive enrollment message.** "al momento de enviar su inscripcion para que registro la revise hay un mensaje en verde que le
  aparece al estudiante que dice "Quedaste inscrito en el curso." cuando realmente aun no se sabe si se podra completar su inscripcion ya que
  se encuentra en estado de revision y eso solo dependera de registro el confirmar su inscripcion o no." After enrolling, the student sees a
  neutral/info message such as «Enviaste tu solicitud de inscripción. Registro la revisará: te avisaremos cuando la confirme.» (pt-BR too),
  never «Quedaste inscrito»; review every intensive enrollment copy (cards, tickets, Home, confirm dialog, backend messages) for the same
  promise.
- **S5 · Blocked subjects clearer.** "en el modulo de rematricula en el portal del estudiante quiero que se le muestre de mejor manera las
  disciplinas bloqueadas o materias bloqueadas, que le quede claro y no solo se muestre texto sin mas." Blocked subjects are a distinct,
  visual section: lock icon, subject name and code, the missing prerequisite(s) as chips (code + name) with their state, a short
  explanation of why and what to do (e.g. «Aprueba Anatomía Humana I para poder llevarla»; suggest an intensive course when one is offered
  for that prerequisite), counts, es/pt-BR, mobile.
- **S6 · Intensive courses sheet redesign (staff).** "la sheet que se habre al hacer clic en el modulo de cursos intensivos debe de mejorar
  bastante el design, no quiero nada de UI generica o deshabrida por favor. hay que darle colores, iconos, microinteracciones, etc." The
  course sheet gets the same visual language as the re-enrollment ticket sheet: season-coloured header band (verano warm / invierno cool) with
  status, stat chips (inscritos vs mínimo with a progress ring/bar, precio, docente, fechas), tinted section cards with icons (horario with a
  mini week grid, inscripciones, pagos, cierre), hover/press microinteractions, animated counters, reduced motion respected, light/dark.
- **S7 · Dependent filters.** "si filtro por el semestre 7 y quiero elegir un grupo especifico lo logico seria que al ya poseer un filtro activo
  que es 7mo sem entonces los grupos que me aparezcan para elegir sean solo de 7mo sem pero en este caso me muestra todos los grupos de todos
  los semestres y eso no esta bien." When a semester filter is active, the group select lists only that semester's groups; changing the
  semester clears a group that no longer matches; same rule anywhere filters depend on each other (check the intensive tickets filters too:
  course options follow the selected period).
- **S8 · Registro changes the student's main group.** "al momento de estar realizando el ticket de rematricula de un estudiante, el personal
  de registro puede cambiarle el grupo que el estudiante elijio previamente en la solicitud de rematricula de su semestre regular que le
  corresponde esto porque a veces se podria dar el caso de que esa turma o grupo ya se haya quedado sin vagas entonces se le puede reasignar a
  otro grupo al estudiante y colocar en la observacion el porque se le cambio de grupo." User decisions: «Sí, con aviso» and «También
  realizada». In the ticket sheet staff can change the main group of a pendiente, observada or realizada request (not anulada) to another
  ready group of the same target semester and window with free places, with a mandatory reason; the group capacity panel is used to pick;
  item groups that clash with the new main group go back to «por asignar» (listed); the change is recorded in the ticket history (who,
  from, to, reason) and the student sees a notice in their re-enrollment (and completed view) «Registro te cambió al grupo X: <motivo>»
  (plus a student notification if a student notification mechanism exists). The receipt and schedule follow the new group.

- **S9 · Review queue for student documents.** User chose design A «Bandeja de revisión» (design/student-documents-review/01-bandeja-de-revision.html
  in /home/pedro/projects/planilla-docuentes; visual and behavioural spec): the staff page splits «Documentos subidos» and «Tipos de
  documento» into tabs; the queue lists submissions oldest first with counters (en revisión, rechazados, aprobados, por vencer, vencidos),
  status filter and search; a large inline viewer (images with zoom/rotate; PDF inline with page navigation where the browser allows,
  download/open fallback) next to the registered data to compare; a decision panel with the student's context (career, semester,
  re-enrollment request state and whether it is blocked by migration, payment status), explicit expiry choice (sin vencimiento / 6 meses /
  1 año / fecha), reason templates editable for rejection, the warning that a decision is final, auto-advance to the next document,
  visible keyboard shortcuts (J/K, A, R, Ctrl+Enter, Esc, +/−/0, [ ], /); approved but expired shows «Vencido», expiring within 30 days
  «Por vencer»; loading/empty/error/preview-failed states; usable on phones (queue → detail).

## Tasks

- T1 · S8 (server) · main group change endpoint, history, student payload; tests · worker · commit —
- T2 · S1, S6, S7, S8 (staff UI) · worker · commit —
- T3 · S3, S4, S5, S8 (student UI) · worker · commit —
- T4 · S2 · design proposals in canvas · worker · —
- T6 · S9 (server) · review queue endpoint with counters, filters, pagination and student context; tests · worker · commit —
- T7 · S9 (UI) · review queue page; tests · worker · commit —
- T5 · all · verify on the local QA data · verify · —

## API contract (T1 provides)

- `PUT /api/admin/reenrollment/requests/{id}/main-group` body `{group_id: int, reason: str (5-500 chars, trimmed)}` → 200 the ticket detail
  (same shape as GET /requests/{id}) plus `unassigned_items: [{subject_code, subject_name}]`. Errors: 404 unknown request/group; 409
  «La solicitud está anulada» (anulada); 422 «El grupo debe ser del semestre de la solicitud» / «El grupo no está habilitado para la
  rematrícula» / «El motivo es obligatorio»; 409 «El grupo {code} ya no tiene cupos»; same group → 422 «La solicitud ya está en ese grupo».
  require_admin. History event: existing kind (e.g. `note`) with `details: {type: "main_group_changed", from_group_id, from_code, to_group_id,
  to_code, reason, unassigned_items}` and actor.
- Student `GET /api/student-portal/reenrollment`: `request.group_change: {from_code, to_code, to_shift, reason, changed_at} | null` (latest
  change).

## Log

- L1 (user, verbatim): "a continuacion te paso algunas anotaciones que realice al momento de estar haciendo QA: para la seccion de los
  tickets en el panel del personal de registro, necesito que en vez de que hagan scroll en la pagina como tal, quiero que hagan scroll solo en
  el componente donde se van almacenando los tickets comprendes?. Necesito mejorar la UI/UX de la seccion "Documentos subidos por
  estudiantes". para ello quiero que me hagas 2 propuestas diferentes en canvas. para el modal de confirmacion que aparece en el portal de
  estudiante me gustaria que se viera mas bonito y agradable visaulmente por favor. otra cosa estuve haceindo qa para la inscripcion de un
  estudiante a un curso de verano o invierno y al momento de enviar su inscripcion para que registro la revise hay un mensaje en verde que le
  aparece al estudiante que dice "Quedaste inscrito en el curso." cuando realmente aun no se sabe si se podra completar su inscripcion ya que
  se encuentra en estado de revision y eso solo dependera de registro el confirmar su inscripcion o no. tambien en el modulo de rematricula en
  el portal del estudiante quiero que se le muestre de mejor manera las disciplinas bloqueadas o materias bloqueadas, que le quede claro y no
  solo se muestre texto sin mas. me di cuenta que Tambien la sheet que se habre al hacer clic en el modulo de cursos intensivos debe de
  mejorar bastante el design, no quiero nada de UI generica o deshabrida por favor. hay que darle colores, iconos, microinteracciones, etc. de
  igual manera probando los filtros que hay en la secciond solicitudes para rematricula e identificado que los filtros en algunos casos no
  poseen relacion es decir si filtro por el semestre 7 y quiero elegir un grupo especifico lo logico seria que al ya poseer un filtro activo
  que es 7mo sem entonces los grupos que me aparezcan para elegir sean solo de 7mo sem pero en este caso me muestra todos los grupos de todos
  los semestres y eso no esta bien. otra cosa al momento de estar realizando el ticket de rematricula de un estudiante, el personal de
  registro puede cambiarle el grupo que el estudiante elijio previamente en la solicitud de rematricula de su semestre regular que le
  corresponde esto porque a veces se podria dar el caso de que esa turma o grupo ya se haya quedado sin vagas entonces se le puede reasignar a
  otro grupo al estudiante y colocar en la observacion el porque se le cambio de grupo."
- L2 (decisions): truncated sentence «me di cuenta que» → «Era todo»; modals → «Todos»; group change notice → «Sí, con aviso»; states →
  «También realizada».
- L3 (decision): «ok voy a elegir la bandeja de revision» → implement design/student-documents-review/01-bandeja-de-revision.html (02 is the alternative).
- L4 (user, verbatim): "ok perfecto, una vez que termines si todo sale verde le metes a las prs, merge y deploy" — authorized chained PRs, merge and deploy once all checks are green.
- L5 (verify, local QA data): S3-S9 met against the real backend; S1 phone scroll trap (overscroll-contain at every width), S1 page scroll at 1280x720, S6 payment tally counting anulada tickets. Fixed with RED tests (check-qa-feedback-staff S1/S6, e2e at 1280x720 and phone wheel), plus a receipt QR pin test for S8.
