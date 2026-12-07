# Student portal: livelier gates, step-by-step enablement, history semester and period average, Spanish/Portuguese

The student portal guides the re-enrollment in order (migration document approved → paid → request), the migration upload and payment sections look alive, the history shows the semester studied and the previous period's average, and the whole student portal is in neutral Spanish with a switch to Brazilian Portuguese.
Branch `feat/student-portal-polish` stacked on `feat/reenrollment-student-gates` (679eb40, unpushed). Delivery: ask-on-risk. Runner: backend pytest; frontend `node --test` scripts + tsc/lint/build. Engram mirror: `odd/student-portal-polish/tasks`.

## Specs

- **S1 · Livelier migration upload.** "me mejores la UI de "Estado migratorio por favor" en el portal de estudiante ya que por ejemplo
  me gustaria que el area de drop a file se vea mas bonoito y hasta con animacion y confirmacion de lo subido". The upload area is a
  real drag-and-drop zone (also click/keyboard to pick a file) with hover/drag-over animation, file preview (name, type, size,
  thumbnail for images), upload progress, and an animated confirmation once uploaded; status (En revisión / Aprobado / Rechazado)
  is clearly shown. Respects reduced motion.
- **S2 · Livelier payment status.** "tambien la seccion de estado de tus pagos. No quiero que se vea generico y sin vida". The
  payments section shows progress per plantilla (paid cuotas / total, amounts), a clear al-día / pending state with color and
  icon, and the link to https://pagos.upds.edu.bo/, with tasteful motion; light and dark themes.
- **S3 · Enablement in order.** "la logica de la habilitacion para la rematricula es que primero el estudiante debe de haber subido
  sus documentos migratorios y una vez el personal de registro lo valide ahi recien se pasaria a hacer su pago para su rematricula
  y una vez hecho su pago en el portal de pagos de la upds yo voy a descargar un reporte de las cuotas pagadas por plantillas de pago
  y se cargara en el importer de SIPAD donde el SIPAD ya sabra quienes habran pagado y se habilitara la rematricula para el
  estudiante correspondiente. [...] no se le puede permitir al estudiante enviar su solicitud de rematricula sin haber cumplido los
  pasos previos por favor." The re-enrollment page shows the steps in order: (1) migration document approved by Registro (only
  foreign students), (2) payment confirmed by the imported report, (3) request. A later step is locked (and says why) until the
  previous one is done; the group selection and the request form only unlock after steps 1-2. The server enforces the same order
  (migration first, then payment) on submit and on completion.
- **S4 · Neutral Spanish.** "quiero que el texto del portal del alumno se encuentren en español neutro". Every student-portal text
  (frontend and student-facing API messages) uses neutral Spanish with «tú» forms (no voseo: «elige», «toca», «tienes», «puedes»).
  Staff pages are out of scope.
- **S5 · Portuguese switch.** "al lado del icono del perfil del estudiante ofrecer la posibilidad de cambiar de idioma a portugues de
  brasil mediante un switch donde tendra dos banderas: - la bandera de españa para representar el español - la bandera de brasil para
  representar el portugues". A switch next to the profile icon (desktop and mobile, also on the student login page) toggles
  Español (Spain flag) / Português (Brazil flag); the choice persists in the browser and translates the whole student portal,
  including student-facing API messages (sent as `Accept-Language`). Data (subject names, plantilla names) stays as stored. Flags
  are inline SVG (emoji flags do not render on Windows).
- **S6 · History shows the semester studied.** "si bien se muestra el "semestre" + "año" y el detalle de las materias con sus notas,
  no se ve el semestre cursado como por ejemplo quinto semestre, octavo semestre, etc." Each term of the academic history shows the
  semester the student studied in it (e.g. «Quinto semestre»), computed like re-enrollment eligibility (the curriculum semester
  with most subjects that term, ties to the higher).
- **S7 · Average of the previous period.** "el promedio debe de ser el promedio obtenido del periodo anterior, es decir si la
  rematricula es del periodo II/2026 el promedio que debe de mostrarse del estudiante es del periodo concluido I/2026." The average
  shown to the student is the one of the concluded regular period before the re-enrollment window's term (window II/2026 → I/2026),
  labelled with that period; without a window, the last regular period with final grades. Same definition as the scholarship
  average in eligibility.
- **S8 · Docs.** `docs/procesos/gestion-estudiantil.md` describes the step order, the language switch and the history fields.

## Tasks

- T1 · S1-S3 · delegated (parallel unit: gates UI + backend gate order) · commit: 273bffd ✓
- T2 · S6-S7 · delegated (parallel unit: history backend + history page) · commit: ef0ceb8 ✓
- T3 · S4-S5 · delegated (after T1-T2, split in T3a frontend / T3b backend, run in parallel) · commits: see git log after 273bffd ✓
- T4 · S8 + seam check + browser QA · inline · docs commit ✓ (no independent verifier: no change names a high-risk item beyond the student-route error handler, covered by tests that admin routes ignore Accept-Language)

## Log

- L1 (2026-12-07, user): "ok necesito me mejores la UI de "Estado migratorio por favor" en el portal de estudiante ya que por ejemplo me gustaria que el area de drop a file se vea mas bonoito y hasta con animacion y confirmacion de lo subido, tambien la seccion de estado de tus pagos. No quiero que se vea generico y sin vida. otra cosa la logica de la habilitacion para la rematricula es que primero el estudiante debe de haber subido sus documentos migratorios y una vez el personal de registro lo valide ahi recien se pasaria a hacer su pago para su rematricula y una vez hecho su pago en el portal de pagos de la upds yo voy a descargar un reporte de las cuotas pagadas por plantillas de pago y se cargara en el importer de SIPAD donde el SIPAD ya sabra quienes habran pagado y se habilitara la rematricula para el estudiante correspondiente. esa es la logica que procuro implementar en el sistema, no se le puede permitir al estudiante enviar su solicitud de rematricula sin haber cumplido los pasos previos por favor. aprovechando tambien quiero que el texto del portal del alumno se encuentren en español neutro y al lado del icono del perfil del estudiante ofrecer la posibilidad de cambiar de idioma a portugues de brasil mediante un switch donde tendra dos banderas: - la bandera de españa para representar el español - la bandera de brasil para representar el portugues ahora tambien quiero que apliques una correcion en el apartado de historial academico ya que si bien se muestra el "semestre" + "año" y el detalle de las materias con sus notas, no se ve el semestre cursado como por ejemplo quinto semestre, octavo semestre, etc. ahora el promedio debe de ser el promedio obtenido del periodo anterior, es decir si la rematricula es del periodo II/2026 el promedio que debe de mostrarse del estudiante es del periodo concluido I/2026."
- L2 (decisions, parent): neutral Spanish uses «tú»; Portuguese covers the student portal UI and student-facing API messages, not stored data; no new i18n dependency unless clearly needed (small typed dictionaries + context); T3 runs after T1-T2 because it touches every student file.
- L3 (evidence): T1 RED observed (gate-order test, enablement helpers); T2 and T3b wrote code before tests (GREEN only); T3a RED observed for check-student-i18n (606 keys, es/pt-BR parity, no voseo, hard-coded text scan). Parent integration: ThemeToggle labels prop (staff defaults unchanged) for the student shell, last voseo helpers neutralized, student_auth MUST_CHANGE_PASSWORD, sent notice shown while the request is new or pending, e2e fixes (history payload shape, receipt total 9.200 with recursado always included, radio locator scoped to main), regular history periods labelled by code («I/2026 · Tercer semestre») because the stored name mixed period and career semester and is not translated, approved document no longer repeats «Aprobado».
- L4 (checks): full backend suite 2098 passed / 68 skipped; frontend tsc, eslint, every test:* script, vite build OK; Playwright e2e/student-portal.spec.ts 31 passed (desktop + mobile).
- L5 (browser QA, PostgreSQL copy): foreign student — tracker «1 Documento migratorio · Falta subir», Pago and Solicitud locked with reasons, group picker hidden; upload → «Documento recibido»; Registro approves → «Pago · Confirmado» card (Pagado 6.000 / Pendiente 1.500 / Total 7.500, MED SIN BECA 4 de 5 cuotas, «Ir al portal de pagos», last import date) and «Solicitud · Disponible». Portuguese switch translates shell, tracker, upload, history («Média do período I/2026»); direct API call with pt-BR returns «Para enviar sua rematrícula, você precisa ter um documento migratório aprovado.» No console errors.
