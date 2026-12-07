# Re-enrollment gates: payment, migration documents, Registro-assigned recursado, prettier tickets

Students can only send a re-enrollment when paid and (foreigners) cleared by an approved migration document; Registro schedules every recursado/pendiente subject; board cards and the ticket sheet get a better design.
Branch `feat/reenrollment-student-gates` stacked on `feat/reenrollment-tickets` (664be67, unpushed). Delivery: ask-on-risk (forecast > 400 lines). Runner: backend pytest; frontend `node --test` scripts + tsc/lint/build. Engram mirror: `odd/reenrollment-student-gates/tasks`.

## Specs

- **S1 · Prettier ticket cards.** "me gustaria que le dieras un design mucho mas bonito a las cards del jira por favor". Board
  cards get a clearer, more polished Jira-like design (hierarchy, status accent, avatar/initials for the assignee, compact
  badges, hover/focus/drag states), light and dark themes, keyboard drag kept.
- **S2 · Better ticket sheet.** "tambien que mejores el design de la sheet que aaprece al dar clic en la card de algun ticket".
  The request sheet is reorganized (header with student, status, assignee and the main actions; sections for payment,
  migration documents, subjects and schedule, history/notes), easier to scan, same behaviour.
- **S3 · Prerequisites are respected.** "en SIPAD existe la malla curricular y dicha malla tiene materias que trancan otras o que
  son prerequisito, entonces se debe de cuidar bastante ese detalle a la hora de hacer rematricula". Only *aprobado* satisfies a
  prerequisite (a subject in progress or being retaken this term does not). A subject whose prerequisite is missing is never
  offered, never sent, never assigned a group by Registro and never completed: the server re-checks on submit, on Registro's
  group assignment and on completion. The student sees each blocked subject with the subjects it is missing.
- **S4 · Registro schedules recursado and pendiente subjects (user: «Todas las asigna Registro»).** "las materias reprobadas que
  debe de recursar el estudiante el no podra elegir en que horario las desea programar, eso se encargara el personal de registro
  y se le debe de informar al estudiante que no se preocupe que su materia sera registrara y se le informara con detalle su
  horario de dicha materia o amterias que recursara". The student only chooses the main group. Every offered recursado and
  pendiente subject is included automatically (no group, no opt-out). The student is told Registro will register and schedule
  them and that the detailed schedule appears in their portal once assigned. Registro assigns a group per subject in the ticket
  (group of that subject in the term, ready, with places, no clash with the main group or other assigned subjects); "Marcar como
  realizada" is blocked until every subject has a group. The student then sees each assigned group and its schedule.
- **S5 · Payment before re-enrollment (user: «Bloquear el envío»).** "en el resumen de montos debe de estar el valor que el
  estudiante ya haya pagado de sus plantillas de pago que se encuentre suscrito, porque para empezar el estudiante no podra
  realizar su rematricula sin antes haber pagado en el portal de pagos de la upds que es este sitio "https://pagos.upds.edu.bo/" y
  que se podria mostrar y explicar en el portal del estudiante". The amounts summary shows, from the imported reports for the
  window's payment period, what the student already paid per plantilla and in total (and what is still due). The student
  cannot send (nor save changes) unless the payment status is *al día*; with no report imported yet they cannot send either. The
  portal explains how to pay at https://pagos.upds.edu.bo/ and that the status updates when Registro imports the next report.
- **S6 · Migration documents before re-enrollment (user: «Sube el archivo y Registro aprueba»).** "el estudiante debe de presentar
  sus documentos para su situacion migratoria, ya que el estudiante sin presentar o subir sus documentos no podra empezar con su
  rematricula, para ello el estudiante tendra 3 alternativas u opciones: Tarjeta vecinal fronteriza: - visto fronterizo /
  Residencia MERCOSUR - Documento MERCOSUR / Hoja de entrada a cualquiera de estos tramites - Constancia de que dieron inicio al
  tramite de cualquiera de los dos documentos migratorios". A foreign student uploads a photo or PDF of one alternative from
  their portal; Registro approves it (optionally with an expiry date) or rejects it with a reason. One approved, unexpired
  alternative clears the student; until then they cannot send. National students are not affected.
- **S7 · Docs.** `docs/procesos/gestion-estudiantil.md` describes the gates, the upload/approval, Registro's group assignment
  and the paid amounts.

## Tasks

- T1 · S3-S5 · delegated (parallel unit A: backend re-enrollment rules + student re-enrollment page) · commits: a8b0b54, 4355b55 ✓
- T2 · S6 · delegated (parallel unit B: migration document submissions backend + student upload + staff review) · commits: a8b0b54, 4355b55 ✓
- T3 · S1-S2 · delegated (parallel unit C: board card + sheet design) · commit: 20543d0 ✓
- T4 · integration (sheet sections from A/B, card badges, student page card from B), S7 docs, seam check, verifier, browser QA · inline · commits: integration in the three above + docs commit ✓

## Log

- L1 (2026-12-07, user): "ok me agrada como esta quedando pero me gustaria que le dieras un design mucho mas bonito a las cards del jira por favor. tambien que mejores el design de la sheet que aaprece al dar clic en la card de algun ticket. otra cosa que quiero es que mejores la logica de la rematricula por ejemplo en SIPAD existe la malla curricular y dicha malla tiene materias que trancan otras o que son prerequisito, entonces se debe de cuidar bastante ese detalle a la hora de hacer rematricula, ahora las materias reprobadas que debe de recursar el estudiante el no podra elegir en que horario las desea programar, eso se encargara el personal de registro y se le debe de informar al estudiante que no se preocupe que su materia sera registrara y se le informara con detalle su horario de dicha materia o amterias que recursara. otra cosa en el resumen de montos debe de estar el valor que el estudiante ya haya pagado de sus plantillas de pago que se encuentre suscrito, porque para empezar el estudiante no podra realizar su rematricula sin antes haber pagado en el portal de pagos de la upds que es este sitio "https://pagos.upds.edu.bo/" y que se podria mostrar y explicar en el portal del estudiante, de igual forma el estudiante debe de presentar sus documentos para su situacion migratoria, ya que el estudiante sin presentar o subir sus documentos no podra empezar con su rematricula, para ello el estudiante tendra 3 alternativas u opciones: 3 alternativas: Tarjeta vecinal fronteriza: - visto fronterizo Residencia MERCOSUR - Documento MERCOSUR Hoja de entrada a cualquiera de estos tramites - Constancia de que dieron inicio al tramite de cualquiera de los dos documentos migratorios"
- L2 (2026-12-07, user answers): recursado «Todas las asigna Registro»; payment «Bloquear el envío»; documents «Sube el archivo y Registro aprueba».
- L3 (evidence, mapping): prerequisites in `curriculum_prerequisites` (direct, only `aprobado` counts, 2 hard-coded equivalences); submit re-checks items but completion does not; `reenrollment_request_items.group_id` NOT NULL; `PaymentPortalInstallment.monto` imported but never summed; migration documents are staff-recorded metadata only (no files), `regularizado` = every active type present, gate only on completion; `Student.is_foreign` from nationality ≠ boliviana.
- L4 (decisions): migration revisions pre-assigned to avoid a fork: unit A `b4d6f8a0c2e3` (revises `a3c5e7f9b1d2`), unit B `c5e7f9b1d3a4` (revises `b4d6f8a0c2e3`). Legacy staff-recorded documents keep clearing a student (no stored data is dropped). Risk to tell the user: in the II/2026 QA 771 of 2450 real students were not *al día* (354 without live cuotas, the 20 OFF case) and could not send under S5.
- L5 (unit evidence): unit A RED observed for the 24 gate tests (19 failed + 5 S3 eligibility tests that already held), GREEN 29; units B and C wrote code before tests (no RED observed; GREEN only). Unit B changed the legacy rule: with no active document type nobody is cleared by it (otherwise an empty catalog would clear every foreign student and defeat S6).
- L6 (integration): mounted RecursadoScheduling and SubmissionReview in the sheet, MigrationSubmissionCard on the re-enrollment page (foreign) and home (foreign, not cleared); card badge «Horario por asignar (n)»; sheet blocks «Marcar como realizada» while subjects lack a group (found in QA: only the API refused it); null-group fix in student_schedule; schedule/prerequisite tests moved to Registro assignment.
- L7 (verifier, high-risk 1 migrations, 2 upload security, 3 gates): no blockers, S3-S6 PASS. Fixed: partial unique index uq_student_migration_submission_in_review (one en_revision per student, concurrent upload -> 409); resubmission drops kept groups that are inactive, not ready or clash with the new main group (back to «Por asignar» instead of a 422 the student cannot fix), and a cancelled request restarts scheduling; orphan file removed if the commit fails. Regression tests added (RED not observed for these).
- L8 (checks): full backend suite 2060 passed / 68 skipped before the verifier fixes; after them the related suites 389 passed (1 old-behaviour test rewritten: clash on resend now returns the subject to Registro). Frontend tsc, eslint, every test:* script, vite build OK. e2e Playwright suite not run.
- L9 (browser QA on the PostgreSQL copy, migrations b4d6f8a0c2e3 + c5e7f9b1d3a4 applied): foreign student with 4 recursado — panel «Presentá tu documento migratorio», send disabled; upload PDF -> «En revisión»; Registro approves in Documentos migratorios; summary «MED SIN BECA 4 de 5 cuotas pagadas · Pagado 6.000 Bs · Pendiente 1.500 Bs»; confirm dialog lists the 4 subjects; card «Recursado (4) · Horario por asignar (4)»; completion blocked until the 4 groups were assigned; student sees «Tu rematrícula fue realizada» with groups (II/2026 copy has no published blocks for them -> «Grupo asignado; el horario se publica pronto»). 0 console/API errors. Note: the portal cuota (1.500) differs from SIPAD's informative estimate (1.600).
