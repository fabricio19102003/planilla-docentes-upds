# Re-enrollment QA round: group filter, 10-subject cap, official receipt with QR, completed view, staff sheet

Findings from the user's QA on the I/2026 simulation: staff filter tickets by group, a request holds at most 10 subjects, the student downloads the receipt only once Registro completes the request and it carries a QR that verifies it publicly, the completed re-enrollment is shown better, and the staff ticket sheet gets a richer look with the groups' capacity and free places.
Branch `feat/reenrollment-qa-round` from master 40d6484. Delivery: work-unit commits; chained PRs, merge and deploy only after the user asks. Runner: backend `python -m pytest` from `backend/` (venv /home/pedro/projects/planilla-docuentes/planilla-docentes-upds/backend/venv); frontend `npm run test:*`, `npx tsc -b`, `npm run lint`, `npm run build`, `npx playwright test`. No migrations and no new dependencies (the routine deployer refuses migrations). Engram mirror: `odd/reenrollment-qa-round/tasks`.

## Specs

- **S1 · Group filter.** "no implementaste el filtro por grupos en el modulo de rematricula en la seccion de los tickets". User
  decision: «Principal o de recursadas». Staff can filter the ticket table, the board and the export by a group of the window: a
  request matches when its main group or any of its item groups is that group. The backend already supports `group_id` on
  `GET /api/admin/reenrollment/requests` and the export (reenrollment.py:598-600); add an endpoint listing the window's groups
  (code, semester, shift) for the filter options, and the select in the filters grid (grouped or labelled by semester).
- **S2 · At most 10 subjects.** "el maximo de materias que un estudiante puede solicitar ser registrado es de 10 materias". User
  decision: «Todas»: regular + recursadas + pendientes (pendientes are included automatically) ≤ 10. Server: quote and submit
  refuse more with 422 «Puedes registrar como máximo 10 materias por rematrícula. Quita {n} para continuar.» (pt-BR in
  student_i18n), nothing stored. Client: counts include pendientes, the limit and the remaining count are visible, extra checks
  are blocked with the same message, and the default choice never exceeds 10 (if all offered subjects exceed 10, the default
  keeps pendientes and fills up to 10 in curriculum order — say which order).
- **S3 · Download only when completed.** "quiero que el comprobante de rematricula el estudiante lo pueda descargar una vez su
  solicitud se haya aprobado o realizado por favor". User decision: «Solo realizada». `GET
  /api/student-portal/reenrollment/receipt.pdf` returns 409 «Podrás descargar tu comprobante cuando Registro realice tu
  rematrícula.» unless the request is `realizada`; `POST /reenrollment/quote/receipt.pdf` is removed; the student UI shows the
  «Descargar comprobante» button only for a completed request (the on-screen informative comprobante stays visible before).
  The staff receipt keeps working in any status.
- **S4 · QR that verifies the receipt.** "en el recibo que el descarga me gustaria que hubiera un QR donde al escanear se compruebe
  la legitimidad de dicho comprobante por favor". User decision: the public page shows «Comprobante completo». The completed
  receipt PDF carries a QR (reportlab's built-in QR, no new dependency) and a short printed verification code. The QR encodes
  `<public base>/verificar/rematricula/<token>`; the token is stateless and unguessable: base64url of the request id and an HMAC
  (SHA-256, server secret `settings.JWT_SECRET`, domain-separated) over request id + `handled_at` of the completion; no DB
  change. Public `GET /api/public/reenrollment-receipts/{token}` (no auth, `Cache-Control: no-store`, constant-time compare,
  rate-limit-friendly, never reveals whether an id exists): valid only if the signature matches, the request is still
  `realizada` and `handled_at` is the signed one; returns the full receipt: term, student full name and document, target
  semester, main group, completed date, subjects (regular/recursadas/pendientes with codes), semester and reprobadas plans,
  status. Otherwise 404 «Comprobante no válido o ya no vigente». The public base URL comes from the request (`X-Forwarded-Proto`
  + `Host`, as nginx forwards them) with an optional `PUBLIC_APP_URL` setting override. Frontend public route
  `/verificar/rematricula/:token` (outside auth) shows a clear «Comprobante válido» / «Comprobante no válido» page with the
  receipt and the UPDS/SIPAD identity, Spanish (neutral), mobile first.
- **S5 · Better completed view.** "una vez realizada la rematricula quiero que en el apartado de rematricual del estudiante se le
  muestre de una mejor manera su rematricular realizada, sus materias y demas detalle por favor." The student's completed view
  shows: a clear «Rematrícula realizada» hero with term, semester, main group and shift, completed date and who completed it
  («Registro»), the subjects grouped (regulares, recursadas, pendientes) with code, name, group and schedule (or «grupo por
  asignar»), the semester plan and reprobadas plan with cuotas, the payment status with the link to pagos.upds.edu.bo, the
  link to «Mi horario», and «Descargar comprobante» (official, with QR). es and pt-BR, light/dark, mobile.
- **S6 · Livelier staff sheet.** "en la sheet que aparece al abrir un ticket de rematricula lo que no me gusta es que solo tiene el
  color blanco y alguno que otro detalle de un color diferente asi que quiero que mejores ese apartado del aspecto visual por
  favor, necesito que hayan mas colores, una tipografia mas gruesa, jerarquia y demas." RequestSheet gets a coloured header
  band by status (pendiente/observada/realizada/anulada), bolder typography and clear hierarchy (student name as title, key
  facts as stat chips: semester, main group, plan, payment, migration), section cards with tinted headers/icons per topic
  (pago green/amber, migración violet, materias blue, montos, contacto, historial), consistent spacing, using SIPAD tokens in
  light and dark, accessible contrast.
- **S7 · Groups with capacity in the sheet.** "en la sheet quiero que al usuario se le muestre de manera clara los grupos
  disponibles con la capacidad actual que poseen y cupos libres por favor." The sheet shows the groups of the request's target
  semester (the main group highlighted) with capacity, taken and free places (bar + numbers, «lleno» state), and the item
  group pickers show the same capacity info clearly. New endpoint `GET /api/admin/reenrollment/requests/{id}/groups` built
  on `groups_for(window, {target_semester}, request.id)`.
- **S8 · Winter courses to test (local only).** "quiero que habras unos cuantos cursos de invierno para probar el flujo y como
  estaran funcionando por favor." Open 3-4 INV/2026 intensive courses in the LOCAL simulation database only (not production),
  enrollable today by QA students whose recursadas/pendientes include those subjects.

## Tasks

- T1 · S1-S4, S7 (server) · backend: groups list endpoint, 10-subject cap, receipt only realizada + remove quote PDF, QR token +
  public verify endpoint + PDF QR, request groups endpoint; tests · worker · commit —
- T2 · S1, S6, S7 (UI) · staff frontend: group filter, sheet redesign, groups capacity panel; tests · worker · commit —
- T3 · S2-S5 (UI) · student frontend + public verify page: cap in subject choice, download only when realizada, completed view,
  `/verificar/rematricula/:token`; es/pt-BR; tests · worker · commit —
- T4 · S8 · local seed of winter courses · parent · —
- T5 · all · verify on the local simulation · verify · —

## API contract (T1 provides, T2/T3 consume)

- `GET /api/admin/reenrollment/windows/{window_id}/groups` → `[{id, code, semester, shift}]` sorted by semester, code.
- `GET /api/admin/reenrollment/requests/{id}/groups` → `{target_semester, main_group_id, groups: [{id, code, shift, semester,
  capacity, taken, free, is_full}]}`.
- Existing `GET …/requests/{id}/items/{item_id}/groups` unchanged (already has capacity/taken/free/is_full).
- Student `GET /api/student-portal/reenrollment`: `request.receipt_available` (bool, true only when realizada); eligibility adds
  `max_subjects: 10`; quote/submit 422 with the S2 message (field `detail`).
- `GET /api/student-portal/reenrollment/receipt.pdf`: 200 only when realizada, else 409 S3 message.
- Public `GET /api/public/reenrollment-receipts/{token}` → 200 `{valid: true, term, student: {full_name, document_number},
  target_semester, main_group: {code, shift}, completed_at, subjects: {regular: [{code,name}], recursado: [...], pendiente:
  [...]}, plans: {semester: {...}, reprobadas: {...}|null}, verification_code}`; invalid → 404 `{detail}`.

## Log

- L1 (user, verbatim): "deten el servidor local. haciendo qa me di cuenta que no implementaste el filtro por grupos en el modulo de
  rematricula en la seccion de los tickets. otra cosa el maximo de materias que un estudiante puede solicitar ser registrado es
  de 10 materias. tambien quiero que el comprobante de rematricula el estudiante lo pueda descargar una vez su solicitud se haya
  aprobado o realizado por favor. en el recibo que el descarga me gustaria que hubiera un QR donde al escanear se compruebe la
  legitimidad de dicho comprobante por favor. tambien una vez realizada la rematricula quiero que en el apartado de rematricual
  del estudiante se le muestre de una mejor manera su rematricular realizada, sus materias y demas detalle por favor. igual en
  la sheet que aparece al abrir un ticket de rematricula lo que no me gusta es que solo tiene el color blanco y alguno que otro
  detalle de un color diferente asi que quiero que mejores ese apartado del aspecto visual por favor, necesito que hayan mas
  colores, una tipografia mas gruesa, jerarquia y demas. de igual forma en la sheet quiero que al usuario se le muestre de
  manera clara los grupos disponibles con la capacidad actual que poseen y cupos libres por favor. aprovechando tambien quiero
  que habras unos cuantos cursos de invierno para probar el flujo y como estaran funcionando por favor."
- L2 (decisions): max 10 → «Todas»; download → «Solo realizada»; QR page → «Comprobante completo»; group filter → «Principal o de
  recursadas».
- L3 (parent decisions): QR with reportlab's built-in QR (no dependency); stateless HMAC token over request id + handled_at (no
  migration; reopening invalidates it; rotating JWT_SECRET invalidates all QRs); public URL from forwarded headers.
