# Student re-enrollment: subject choice, payment plans, "te falta pagar", receipt PDF and group lock

The student chooses the regular and recursado subjects they take, sees the payment plan that results (beca, diferenciado or sin beca, plus reprobadas), the exact amount missing for the first cuota, downloads a receipt-like PDF, and cannot change the group while Registro reviews the request.
Branch `feat/reenrollment-payment-plans` from `origin/master` 4d3c8f3. Delivery: work-unit commits on the branch; push/PR are the user's decision. Runner: backend `python -m pytest` from `backend/`; frontend `node --test` scripts (`npm run test:reenrollment`, `test:student-reenrollment-editorial`, `test:reenrollment-design`, `test:student-i18n`, `test:student-pages`, `test:student-portal`) + tsc/lint/build; e2e `npm run test:e2e`. Engram mirror: `odd/reenrollment-payment-plans/tasks`.

## Specs

- **S1 · Download the receipt.** "en la seccion o componente donde dice comprobante informativo necesito que en vez de que diga
  imprimir comprobante, diga descargar comprobante y se pueda descargar en pdf por favor." The "Comprobante informativo" button
  reads «Descargar comprobante» (pt-BR equivalent) and downloads a PDF of exactly what the comprobante shows (works before the
  request is sent: it reflects the current subject choice and plan; after sending it reflects the sent request).
- **S2 · Receipt look.** "necesito que el comprobante informativo sea como un recibo por favor debe de tener dicho aspecto." Both
  the on-screen comprobante and the PDF look like a receipt (narrow ticket, header with UPDS/SIPAD and period, student data,
  line items with amounts, dashed separators, totals, footer note). The PDF is in the student's language (es / pt-BR).
- **S3 · Remove the upper download.** "quiero que quites el boton que dice descargar comprobante pdf que esta en la seccion de
  arriba donde se muestra el flujo que siguio la solicitud de rematricula". The standalone «Descargar comprobante (PDF)» button
  near the request flow/tracker is removed; S1 is the only download.
- **S4 · Clearer subjects.** "tambien uqiero que se muestre de una manera mas clara las materias del semestre que llevara el
  estudiante". The subjects the student will take are shown clearly, grouped (regular of the target semester, recursadas,
  pendientes), each with code and name, with counts, and blocked subjects shown apart with their missing prerequisite.
- **S5 · One payment portal.** "todas las cuotas se pagan en pagos.upds.edu.bo no importa si es de su mensualidad normal, de
  materias reprobadas, rotacion, carnet, etc. todo se paga por el portal de pagos." The payment section and the receipt state
  that every cuota (mensualidad, reprobadas, rotación, carnet, uniforme, etc.) is paid at https://pagos.upds.edu.bo/ and link it.
- **S6 · Group locked while in review.** "el estudiante no puede alterar el grupo que elijio matricularse mientras este en un
  estado de revision por parte de registro, eso hay que dejarlo visualmente bastante claro para el estudiante." User decision:
  locked in states «pendiente» and «observada». While locked, the student cannot change the main group nor the subject choice
  (the request content is read-only); the UI says clearly why (Registro is reviewing it) and that the only way to change it is to
  cancel the request (cancel stays allowed in pendiente/observada while the window is open) and send a new one. The server
  refuses a resubmission that changes the group or subjects while the request is pendiente/observada.
- **S7 · Exact "te falta pagar".** "Para el estado de pagos pendientes hay una seccion donde se le dice al estudiante "te falta
  pagar" y actualmente creo que sale un monto de 0bs cuando en realidad debe de aparecer el monto que le hace falta de pagar su
  primera cuota para poder realizar la solicitud de inscripcion". The amount shown is what the student must still pay to be
  enabled: (a) when the imported report has cuotas of the window's period for the student, the sum of the unpaid «Cuota 1» of
  each live plantilla of the period plus any overdue (VENCIDO, never paid) cuota of earlier periods, listed per plantilla;
  (b) user decision: when the report has no cuotas of the period for the student, the amount computed by SIPAD = cuota 1 of the
  plan that applies (S8) + cuota 1 of the reprobadas plan (S9) for the current subject choice; extras (carnet, uniforme, rotación)
  are only shown when they appear in the report. Never «0 Bs» while the student is not al día.
- **S8 · Plans of the semester.** Verbatim:
  "- para beca desafio (20% off) 5 cuotas de 1320bs -> para que un estudiante tenga este plan de pago debe de nunca haber
  reprovado ninguna materia y conservar un promedio del anterior semestre que sea de 61 o mas
  - para beca fundador (50% off) 5 cuotas de 825bs -> para que un estudiante tenga este plan de pago debe de nunca haber
  reprovado ninguna materia y conservar un promedio del anterior semestre que sea mayor a 64
  - plan sin beca son 5 cuotas de 1650bs
  - plan de 20% off diferenciado es cuando un estudiante solo podra llevar entre 5 a 6 materias en el semestre y puede ser que
  tenga materias de su semestre regular y de arrastre o recursando.
  - plan de 50% off diferenciado es cuando un estudiante solo podra llevar entre 1 a 4 materias en el semestre y puede ser que
  tenga materias de su semestre regular y de arrastre o recursando"
  Clarification (user): "mira la idea es poder determinar si el estudiante continua con su beca o no, por lo general no existen
  semestres que tengna menos de 5 materias entonces si el estudiante no cumple con ambos requisitos para mantener cualquiera de
  los dos tipos de beca que se le ofrece entonces automaticamente pasa a un estudiante sin beca hasta que el en su solicitud de
  rematricula elija entre 5 o 6 materias o 4 materia so menos y ahi entra como candidato a aplicarse uno de los planes
  diferenciados que ofrecemos". Counted subjects (user decision): regular + recursadas chosen (pendientes do not count).
  Rule (corrected, see L6): Fundador if never failed and average > 64 (825 × 5); else Desafío if never failed and average ≥ 61
  (1320 × 5); else by the share of the target semester: counted = chosen regular + recursadas (pendientes do not count),
  total = subjects of the target semester in the malla (elective slots included); counted/total ≤ 50% → Diferenciado 50%
  (825 × 5); > 50% and ≤ 75% → Diferenciado 20% (1320 × 5); > 75% → Sin beca (1650 × 5). Examples: 8 subjects 1-4 / 5-6 / 7-8;
  6 subjects (5th) 1-3 / 4 / 5-6; 9 subjects 1-4 / 5-6 / 7-9. A student with a beca keeps it whatever the count. The average
  is the existing one (last regular term with final grades). A diferenciado plan is applied automatically, and the receipt
  (student and staff PDF and the on-screen comprobante) and the staff request view highlight it so Registro reviews it before
  completing the request.
- **S9 · Reprobadas.** "se esta cobrando hasta un maximo de 3 materias reprobadas aunque el estudiante haya reprobado 8 o 9 pero
  nosotros solo le cobraremos un maximo de 3 materias reprobadas y las demas son gratias para que el pueda decidir cual llevarlas
  tambien: - plan de pago reprobada 1 -> 5 cuotas de 240bs - plan de pago reprobada 2 -> 5 cuotas de 480bs - plan de pago
  reprobada 3 -> 5 cuotas de 720bs". The reprobadas plan follows the number of recursadas the student chooses, capped at 3
  (0 → none; 1 → 240 × 5; 2 → 480 × 5; ≥ 3 → 720 × 5).
- **S10 · Extra cuotas.** "uniforme (suele ser para estudiantes nuevos de primer semestre) 800bs el kit de uniforme completo -
  carnet -> pagan todos los tipos de estudiantes una vez al año, 250bs - rotacion -> pagan solo los estudiantes que estan
  cursando el 5to, 6to y 8vo semestre 5 cuotas de 100bs". User decision: these come only from the imported payment report; when
  the report has such plantillas for the student they are listed with their cuotas and paid/pending state.
- **S11 · Pay all or monthly, clearly.** "Para todos los planes de pago el estudiante puede elegir si desea pagar todas sus cuotas
  o si quiere ir pagando mes a mes las cuotas que le correspondan segun sus planes de pago. lo que deseo es que la informacion se
  le muestre de manera clara al estudainte y como le corresponda, esta informacion se ira actualizando a medida que se vayan
  cargando los reportes de las plantillas de pago que se suban en SIPAD." For each plan the student sees cuota amount, number of
  cuotas and total, and that they can pay everything at once or cuota by cuota; the paid/pending state per plantilla comes from
  the latest imported report.
- **S12 · Choose subjects, see plan, then pay (user decisions).** The student chooses which offered regular and recursado subjects
  to take (at least one; pendientes stay included automatically; blocked ones are never selectable). User decision on order:
  "Elige, ve su plan, paga": after the migration step (foreign students), the student can compose the choice and see the plan and
  the cuota-1 amount before paying; sending the request still requires being al día (existing server gate). The choice survives a
  page reload on the same device (browser storage) until the request is sent. The sent request stores the chosen subjects and the
  resulting plans so Registro and the receipt show them.

## Tasks

- T1 · S6, S7, S8, S9, S12 (server) · backend rules + API: plan computation, desafío ≥ 61, subject selection on submit (optional
  field, default = all offered, for old clients), quote endpoint, snapshot with plans, group/content lock, cuota-1 amount; tests ·
  worker · commit 8d5b607
- T2 · S1, S2, S5, S11 (PDF) · backend receipt PDF: receipt look, quote (pre-send) and sent-request variants, es/pt-BR, pagos
  portal note; tests · worker (after T1) · commit f79e5c7
- T3 · S1–S7, S10–S12 (UI) · frontend: subject choice, clearer subjects, plan and payment display, "te falta pagar", receipt-like
  comprobante with «Descargar comprobante», remove upper download, group lock message, i18n es/pt-BR; tests · worker · commit 0dbf693
- T5 · S8 (L6) · diferenciado by share of the semester + highlight for Registro (backend plans, PDF, UI, staff view); tests · worker · commit (see chain PR 04)
- T4 · all · verify end to end on the local simulation DB + e2e · verify · PASS S2-S12; S1/S9 receipt of pre-change requests fixed (see L5)

## API contract (T1 provides, T2/T3 consume)

- `GET /api/student-portal/reenrollment` adds `plans` (for the default choice = all offered) and keeps existing keys; `payment`
  adds `due = {amount, source: "report"|"computed", lines: [{label, amount}]}` (S7).
- `POST /api/student-portal/reenrollment/quote` body `{regular: [code], recursado: [code]}` → `{plans: {semester: {category,
  label, cuota, cuotas, total, counted_subjects}, reprobadas: {subjects, charged, cuota, cuotas, total} | null}, due: {...}}`;
  422 with a student-facing message when a code is not offered/blocked or the choice is empty.
- `POST /api/student-portal/reenrollment/request` accepts optional `regular`/`recursado` code lists (absent → all offered);
  409 «Tu solicitud está en revisión por Registro: no puedes cambiar el grupo ni las materias. Si necesitas cambiarla, anúlala y
  envía una nueva.» when pendiente/observada and the group or subjects differ.
- Receipt: `GET /api/student-portal/reenrollment/receipt.pdf` (sent request) and `POST /api/student-portal/reenrollment/quote/receipt.pdf`
  (same body as quote) → `application/pdf`, filename `comprobante-rematricula-<term>.pdf`; `?lang=pt-BR` or the request language.

## Log

- L1 (user, verbatim): "en la seccion o componente donde dice comprobante informativo necesito que en vez de que diga imprimir
  comprobante, diga descargar comprobante y se pueda descargar en pdf por favor. tambien uqiero que se muestre de una manera mas
  clara las materias del semestre que llevara el estudiante y otra aclaracion todas las cuotas se pagan en pagos.upds.edu.bo no
  importa si es de su mensualidad normal, de materias reprobadas, rotacion, carnet, etc. todo se paga por el portal de pagos. y
  quiero que quites el boton que dice descargar comprobante pdf que esta en la seccion de arriba donde se muestra el flujo que
  siguio la solicitud de rematricula y necesito que el comprobante informativo sea como un recibo por favor debe de tener dicho
  aspecto. tambien el estudiante no puede alterar el grupo que elijio matricularse mientras este en un estado de revision por
  parte de registro, eso hay que dejarlo visualmente bastante claro para el estudiante. Para el estado de pagos pendientes hay una
  seccion donde se le dice al estudiante "te falta pagar" y actualmente creo que sale un monto de 0bs cuando en realidad debe de
  aparecer el monto que le hace falta de pagar su primera cuota para poder realizar la solicitud de inscripcion, ahora a
  continuacion te voy a explicar como nosotros en la upds sede cobija determinamos a que plan de pago ira asignado un estudiante:
  [plans S8] Ahora adicional a los planes de pago de su semestre, el estudiante puede tener mas cuotas a las cuales debe de pagar,
  por ejemplo: [extras S10] Ahora se esta implementando la cobranza de materias reprobadas, [...] [reprobadas S9] Para todos los
  planes de pago el estudiante puede elegir si desea pagar todas sus cuotas o si quiere ir pagando mes a mes [...] (S11)."
- L2 (decisions): beca/diferenciado → clarification quoted in S8; count = «Regulares + recursadas»; lock = «Pendiente y observada»;
  extras = «Del reporte de pagos»; choose subjects = «Sí, regulares y recursadas»; order = «Elige, ve su plan, paga»; amount
  without report = «El calculado por SIPAD».
- L3 (evidence): "Imprimir comprobante" only replays a CSS animation (PrintReceipt.tsx); "te falta pagar" reads
  `payment.paid.totals.monto_pendiente ?? 0` (reenrollment-view.ts:442), 0 when the report has no cuotas of the period, and
  ignores overdue earlier cuotas; scholarship uses `average > 61` for desafío (reenrollment_eligibility.py:80-92); submit only
  takes `main_group_id` and lets pendiente/observada change group (reenrollment.py:382-468); item kinds are DB-constrained to
  recursado/pendiente, so chosen regular subjects live in the request snapshot (no migration).
- L4 (parent decision, flagged to user): with S8 as stated, a student without beca who takes all 5–6 subjects of a short semester
  (e.g. 5th has 6) gets Diferenciado 20%; implemented literally.
- L5 (verify T4): all specs PASS on the I/2026 simulation copy except the sent-request PDF of requests stored before plans
  existed (no `snapshot.plans`): it printed only the scholarship line and dropped the reprobadas plan (e.g. I-470990, 6 recursadas:
  PDF 8.250 Bs vs screen 10.200 Bs). Fixed by computing those plans with `reenrollment_plans.plans_for` from the stored subjects;
  regression tests added; checked against I-470990 in the simulation DB (Plan diferenciado 20% + Materias reprobadas (6)).
- L6 (user, verbatim): "Respondiendo a tu pregunta, en este caso se implemento de manera incorrecta porque el tema del diferenciado
  20% y 50% es mas para estudiantes que se encuentran en una situacion acedmica compleja y que por ciertas razones no pueden llevar
  todas sus materias de su semestre regular. preguntame lo que tengas dudas, por mas que el 5to semstre tenga 6 materias no debe de
  entrar directamente a lo de 20% o 50%, tal vez seria mejor decir que los estudiantes que solo llevan el 60% de sus materias de su
  semestre regular o con materias de diferentes semestres ellos si pueden obtar por la 20% off y los que llevan el 50% de las
  materias pueden obtar por la de diferenciado 50% off". Decisions: base = subjects of the semester in the malla; count = regular +
  recursadas; cuts «≤50% → 50%; >50% y <100% → 20%» "pero que el 7 y 8 entren directamente a sin beca", generalized as
  «≤50% / ≤75% / más»; "que sea automatico pero que en le ticket se detalle o se resalte para que le personal de registro lo revise
  antes de realizar la matriculacion". Merge of PRs #272-#274 held until fixed.
