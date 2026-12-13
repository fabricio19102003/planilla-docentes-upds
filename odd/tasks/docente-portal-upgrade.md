# Teacher portal upgrade: payment-first home, task-grouped navigation, my attendance, exams

The teacher portal (/portal, role docente) follows design B «Espacios de trabajo por tarea» (design/docente-portal-upgrade/02-espacios-por-tarea.html in /home/pedro/projects/planilla-docuentes): a home that leads with the payment, a sidebar grouped by jobs, a clearer monthly payroll, the teacher's own attendance and an exams section inside the portal.
Branch `feat/docente-portal-upgrade` from master 3bf5a18 (production). Delivery: work-unit commits; PRs, merge and deploy only when the user asks. No migration expected. Runner: backend `python -m pytest` from `backend/` (venv /home/pedro/projects/planilla-docuentes/planilla-docentes-upds/backend/venv); frontend `npm run test:*`, `npx tsc -b`, `npm run lint`, `npm run build`, `npx playwright test`. Engram mirror: `odd/docente-portal-upgrade/tasks`.

## Specs

- **S1 · Design B.** "ok elijo el design B, pero quiero que el pago sea claro para el docente y se lu muestre al inicio porque es lo
  que mas le interesa al docente. tambien el docente debe de tener un apartado para poder ir al sistema de examenes asi como lo ahce el
  portal de alumno". The portal implements the artboard 02-espacios-por-tarea.html (read it in a browser or as HTML; it is the visual
  and behavioural reference, including its states and mobile layout) with SIPAD's real components and tokens.
- **S2 · Grouped navigation.** Sidebar groups: Inicio; Mi dictado (Mi horario, Mi asistencia, Reservar aula, Exámenes); Mis pagos
  (Planilla del mes, Histórico, Carta de retención — hidden when the teacher has no retention, as today); Comunicación (Mensajes with the
  unread badge, Solicitudes, Notificaciones); Cuenta (Mi perfil). Collapsible/icon mode and the mobile menu keep working; page titles in
  the header follow the new names. Old links keep working: `/portal` is the new Inicio and the payroll moves to `/portal/planilla`;
  links that pointed to the old payroll (notifications, e-mails) still land on the payroll (redirect or both paths).
- **S3 · Payment-first home.** User decision: «El último publicado». Inicio leads with the latest published month's payment: líquido in
  large type, published date, invoice vs retention letter with the next action (generate the letter / issue the invoice), the formula
  in plain words and numbers (horas × tarifa = bruto − RC-IVA ± ajuste = líquido, using the returned values, theory and practice
  shown clearly), the difference vs the previous published month, and «Ver detalle de la planilla». Below, the state of the month in
  progress («Noviembre: corte abierto hasta el 20/Nov» or «publicada»). States: loading, no payroll published yet (empty, explains
  when it will appear), error with retry. Then, de-emphasized: today's classes/next class, pending items (carta pendiente, solicitudes
  respondidas, mensajes sin leer) and quick access to the work spaces including Exámenes.
- **S4 · Clear monthly payroll.** «Planilla del mes» (/portal/planilla) as in the artboard: month selector over published months, the
  one-line formula, the corte → publicación timeline (needs `published_at`), per-subject table (materia, grupo, tipo teórica/práctica,
  horas, bruto, retención, ajuste, neto, total row) with mobile cards, months history chart, days without classes, and «¿Algo no
  cuadra?» linking to Solicitudes/Mensajes. Existing behaviour (theory/practice blocks, invoice instruction, admin override note,
  period notes) is preserved.
- **S5 · My attendance.** User decisions: «Sí, incluirla»; «Todos, el abierto rotulado»; «Teóricas y prácticas». New page
  /portal/asistencia: month selector; for the logged-in teacher only, theory classes (biometric AttendanceRecord: date, schedule,
  subject/group, entry, exit, status ATTENDED/LATE with minutes/NO_EXIT/ABSENT, paid hours) and practice classes
  (PracticeAttendanceLog with its own statuses) in two sections with summaries; a month whose payroll is not published is labelled
  «Provisional: puede cambiar hasta que se publique la planilla»; «sin datos todavía» (not processed) is distinct from «sin clases»;
  a link to request the detail (Solicitudes) when something looks wrong. Backend: new read-only endpoint(s) under /api/portal scoped by
  `current_user.teacher_ci` only (never a teacher parameter), require_docente, no raw biometric dumps.
- **S6 · Exams inside the portal.** «Exámenes» page at /portal/examenes inside the portal layout, like the student portal's exams
  page: explains that it opens with the SIPAD session, what the teacher can do there, a primary «Abrir sistema de exámenes» button
  (no automatic redirect on mount), states listo/abriendo/no configurado (503)/error with retry, using the existing staff handoff
  `POST /api/integrations/exams/handoff`. The standalone /examenes route keeps working for admins and old links.

## Tasks

- T1 · S3-S5 (server) · `published_at` in billing responses, attendance endpoint(s) theory+practice, provisional flag; tests · worker · commit —
- T2 · S1-S6 (UI) · navigation groups, Inicio, Planilla, Mi asistencia, Exámenes, redirects; tests + e2e mocks · worker · commit —
- T3 · all · verify against a local copy with real data · verify · —

## Log

- L1 (user, verbatim): "ok perfecto ahora quiero que me ayudes a darle un upgrade a la UI del portal docente por favor, para ello quiero
  que me hagas 3 propuestas de design, que sean diferentes y que aporten utilidad y mejora real para la ui/ux"
- L2 (user, verbatim): "ok elijo el design B, pero quiero que el pago sea claro para el docente y se lu muestre al inicio porque es lo
  que mas le interesa al docente. tambien el docente debe de tener un apartado para poder ir al sistema de examenes asi como lo ahce el
  portal de alumno" — then "ok no es necesario que me refreswues el canvas, simplemente cuando lo tengas lsto empieza con las
  actualizaciones".
- L3 (decisions): Mi asistencia «Sí, incluirla»; home payment «El último publicado»; attendance months «Todos, el abierto rotulado»;
  practices «Teóricas y prácticas».
- L4 (evidence, explore): /portal is BillingPage (GET /portal/billing/current, calendar month, 404 when unpublished) and history
  (/portal/billing/history); BillingResponse lacks published_at (model has it); invoice vs retention from has_retention; nav flat in
  lib/navigation.ts docenteNav (already links /examenes) and Sidebar DocenteSidebarNav; admin GroupAccordion reusable; /examenes is
  outside Layout and redirects on mount; AttendanceRecord statuses ATTENDED/LATE/NO_EXIT/ABSENT with late_minutes, mutable
  (reprocessing); practices in PracticeAttendanceLog; check-navigation.mjs and e2e/portal-navigation.spec.ts pin current names;
  e2e mockAuthenticatedDocente mocks only notifications/schedule/detail-requests.
- L5 (design): design/docente-portal-upgrade/ (canvas root /home/pedro/projects/planilla-docuentes) has 01-hoy-primero, 02-espacios-por-tarea, 03-linea-de-tiempo; the CHOSEN artboard handed off is 02-espacios-por-tarea.html (iterated: Inicio default and payment-first hero with «Qué debes hacer» and «Cómo se calcula», Exámenes screen with listo/abriendo/no configurado/error, Exámenes under «Mi dictado»); 01 and 03 are alternatives.
- L6 (verify T3, real data): S2/S3/S4/S6 PASS, security PASS, money == snapshot for 4 teachers; S5 FAIL: (1) «Provisional» banner on published months because a section the teacher has no classes of stays provisional; (2) practice grid generated with default status `absent` (practice_attendance.py:147) and Nov payroll paid with discount_mode=full → teachers saw every class «Falta», «Horas pagadas 0 h». Production has 0 attendance_records / 0 biometric_records. Advisories: processed is global, copy («y suma» → «y se suma», «· prácticas» case, TOTAL «- Bs 0,00», «1 páginas»), timeline shows carta/factura action for past months.
- L7 (decisions): practices «"Sin registrar" + horas de la planilla» (unmarked rows never shown as absences; paid hours from the published payroll; say when the month was paid without attendance discount); theory «Ocultarla si no hay datos» (hide the theory section when the teacher has no processed marks).
