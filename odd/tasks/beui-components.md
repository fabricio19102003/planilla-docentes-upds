# beUI look for SIPAD: animated select everywhere, migration file upload, staff leaderboard

SIPAD's shared select takes the beUI animated-select look on top of its existing Base UI select and replaces every native select, the student migration upload uses the free beUI file-upload, and admins see a leaderboard of the staff who attended the most re-enrollment requests.
Branch `feat/beui-components` from `origin/master` af9e0df. Delivery: work-unit commits; the user asked to push chained PRs and merge them. Runner: backend `python -m pytest` from `backend/`; frontend `node --test` scripts (`npm run test:*`), `npx tsc -b`, `npm run lint`, `npm run build`; e2e `npm run test:e2e`. Engram mirror: `odd/beui-components/tasks`.

## Specs

- **S1 · Animated select look.** "este estilo de select quiero utilizar para el sistema de SIPAD: - pnpm dlx shadcn add
  @beui-pro/animated-select". User decisions: no beUI Pro license → free MIT registry `@beui/select` as the reference look;
  «Estilo beUI sobre el select actual (recomendado)»: restyle SIPAD's shared select (`frontend/src/components/ui/select.tsx`,
  coss on `@base-ui/react/select`) so it looks and moves like beUI select (pill trigger, panel that drops from the trigger,
  gliding highlight under the active item, checkmark on the chosen item, smooth open/close), keeping its exports and API
  (`items`, `value | null`, `onValueChange`, render-function `SelectValue`, `id`/`aria-*` on the trigger, `disabled`), Portal
  positioning (works inside dialogs/sheets), keyboard and screen-reader behaviour, light/dark themes and reduced motion. No
  sounds ("¿Desactivo los sonidos del select? — Sí, sin sonido"). Code borrowed from beUI keeps its MIT notice.
- **S2 · Everywhere in SIPAD.** "Todo SIPAD": the 39 native `<select>` elements (22 staff files, list in T2) become the shared
  select, keeping labels (`htmlFor`/`id`), `required` semantics (validation message when empty), disabled states and the same
  values sent to the API. Tests that pin native selects (e2e `selectOption`, `check-*.mjs` regexes) are updated to the new
  component, never weakened.
- **S3 · Migration file upload.** "me interesa utilizar el siguiente componente para la seccion de subir los archvos de
  migracion: - pnpm dlx shadcn add @beui-pro/file-upload". User decisions: free MIT `@beui/file-upload` instead; add the
  dependency `@floating-ui/dom` («Sí, agregarla»). The student migration document upload uses it: one file at a time
  (`multiple={false}`, `maxFiles={1}`), drag and drop, paste and browse, the alternative still chosen first, same accepted
  types (PDF, JPG, PNG, WebP) and 10 MB limit with the existing student messages, real upload progress from the existing
  `useUploadMigrationSubmission`, retry and remove, success/error states, es and pt-BR texts through `useStudentT`, SIPAD
  colour tokens (beUI's theme is NOT installed: its `--success`/`--warning` clash with SIPAD's), light/dark, reduced motion,
  keyboard accessible. Server behaviour unchanged.
- **S4 · Staff leaderboard.** "esto me gustaria implementar para saber quienes han concluido mas tickets del personal
  administrativo: - pnpm dlx shadcn add @beui-pro/leaderboard". User decision: «Realizadas + observadas»: count, per staff user,
  the re-enrollment requests they completed («realizada») or observed («observada»), each (request, action) once per person
  even if reopened; group scheduling (`scheduled`), notes and assignments do not count. Shown to admins in the re-enrollment
  page metrics as a leaderboard card in SIPAD's style (no Pro code): podium for the top 3, ranked list with total, realizadas
  and observadas per person, period tabs «Semana» (last 7 days), «Mes» (last 30 days) and «Ventana» (the selected window),
  empty state, the signed-in admin's own row highlighted. Uses `actor_user_id` (falls back to `actor_name` when the user was
  deleted).

## Tasks

- T1 · S1 · restyle shared select (ui/select.tsx + highlight/motion), tests · worker · commit —
- T2 · S2 · migrate native selects in the 22 files + their tests/e2e · worker · commit —
- T3 · S3 · @beui/file-upload + @floating-ui/dom + student migration upload, tests · worker · commit —
- T4 · S4 · leaderboard endpoint + card, tests · worker · commit —
- T5 · all · verify: backend 2318 passed; frontend all test:* + tsc + lint + build; e2e 100 passed, 14 failed identical to master af9e0df (first-login voseo, nav count, chat) · parent · —

## Log

- L1 (user, verbatim): "ok perfecto ahora me interesa utilizar el siguiente componente para la seccion de subir los archvos de
  migracion: - pnpm dlx shadcn add @beui-pro/file-upload este estilo de select quiero utilizar para el sistema de SIPAD: - pnpm
  dlx shadcn add @beui-pro/animated-select esto me gustaria implementar para saber quienes han concluido mas tickets del
  personal administrativo: - pnpm dlx shadcn add @beui-pro/leaderboard"
- L2 (decisions): token → «No tengo licencia»; select scope → «Todo SIPAD»; leaderboard → «Realizadas + observadas»; variant →
  «@beui/select»; sounds → «Sí, sin sonido»; dependency → «Sí, agregarla»; integration → «A · Estilo beUI sobre el select actual
  (recomendado)».
- L3 (evidence): beUI Pro needs a paid `BEUI_PRO_TOKEN` (none here); free `@beui` registry is public MIT
  (github.com/starc007/ui-components). SIPAD select = coss/Base UI, 33 instances in 19 files, all via
  Select/SelectTrigger/SelectValue/SelectPopup/SelectItem; beUI select has no Portal, z-20, no id/aria pass-through, no
  form integration → restyle instead of replace. Native selects: 39 in 22 files (staff only). Migration upload today:
  DropZone.tsx + MigrationSubmissionCard.tsx, 10 MB, PDF/JPEG/PNG/WebP, backend sniffs magic bytes. Leaderboard source:
  ReenrollmentRequestEvent (kind completed/observed, actor_user_id, actor_name, created_at); metrics card area in
  MetricsPanel.tsx; all /api/admin/reenrollment routes require_admin.
- L4 (decision): migration upload «Con confirmación (como hoy)»: the file is uploaded only after the student presses the submit button, never on add.
