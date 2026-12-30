# Login redesign («La cinta»)

Branch `feat/login-redesign` from `87b82a1` (live). Both logins become one family, following the design the user made: `/home/pedro/projects/planilla-docuentes/design/login-family/04-cinta.html` (hashes `#/personal`, `#/estudiantes`, `#/estados`).
Look only: no backend, no migration, no change in how anybody signs in.

## Specs
- L1 `/login` reproduces `#/personal` and `/estudiante/login` reproduces `#/estudiantes`, on desktop and phone: photo, slanted tape, color block with the large sentence and arcs, form on white, wordmark «UPDS Cobija», footer. Colors, sizes, radii and spacing are those of the design. The preview bar on top is not part of it.
- L2 In the student login the language switch shows flags instead of ES / PT, user's words: «en vez de mostrar es o br para el switch de idiomas deben de aparecer las banderas para que el usuario comprenda mejor a que se refiere eso y pueda cambiar el idioma». Flags are inline SVG (never emoji: Windows does not draw them): Spain for Español, Brazil for Português. Accessible name and tooltip «Español» / «Português», `aria-pressed`, target of at least 44 px, and the chosen one is recognisable without relying on color alone.
- L3 States follow `#/estados`: wrong data, expired session, sending. The states that exist today and are not drawn there (no connection, closed after several attempts, anything else the current pages show) keep their meaning and use the same style.
- L4 Everything the pages do today still works: same fields, autocomplete, show password, redirects after signing in, link to the other login, «No puedo entrar» with its three screens (ask, follow with a code, conversation), installed-app launch, focus and screen reader messages.
- L5 The first-time panel appears only when access with the birth date is on. When it is off the page keeps today's behaviour, and the layout does not look broken.
- L6 Every student text exists in es and pt-BR, including the large sentence and the tape; the photo's alternative text too. Texts already approved are not reworded unless the design shows other words.
- L7 Both logins are always light, also with the dark theme chosen, because the design is light: no unreadable mix, and the theme of the rest of the app is untouched.
- L8 Fonts and photos are served by us (the CSP allows only `'self'`): the title font is a small subset of Archivo (OFL, licence kept in the repository) at the weight and width of the design; the body uses the font the app already loads unless Inter is already there. No text jump that moves the form. Photos are WebP with fixed proportions, a lighter one on phones, and the student one costs little on a slow connection.
- L9 At 1366x768 and 390x844 the button «Ingresar» is visible without scrolling. Nothing overflows horizontally at 320 px, nor with 200 % zoom. With the phone keyboard open the focused field stays visible.
- L10 Contrast is AA, focus is visible, `prefers-reduced-motion` is respected.

## Tasks
- [x] T1 [L1-L10] Both logins, tests and checks, one reviewable commit or two.
- [x] T2 Parent: look at the captures, suites on the final commit, show it in QA.
- [ ] T3 Publish after the user's approval and with the use of the photos confirmed.

## Log
- L1 (user, 2026-12-30): «ok quiero que me ayudes a mejorar mucho el aspecto del login para el sistema de upds cobija.»
- L2 (user, 2026-12-30): «ok prepare un design que me gusto aparte, lo deje en la siguiente ruta para que lo adaptemos e implementemos por favor "/home/pedro/projects/planilla-docuentes/design/login-family/04-cinta.html" solo que en el portal de estudiante para el login en vez de mostrar es o br para el switch de idiomas deben de aparecer las banderas para que el usuario comprenda mejor a que se refiere eso y pueda cambiar el idioma.»
- L3 (parent): Bolivia's flag for Español because the campus is in Bolivia; both logins stay light because the design has no dark version.
- L4 (user, 2026-12-30): «si obvio podemos usar la foto de las estudiantes. nos dieron su permiso»
- L5 (user, 2026-12-30): «ok apruebo como quedo y lo de la bandera creo que rpefiero que sea la de espana para que haga alucion al idioma realmente.» Replaces L3 on the flag.
- L6 (parent, 2026-12-30): on 46be367 all check scripts, tsc and lint pass; Playwright 1428 passed, 257 skipped, 1 failed (`admin-enrollment-changes.spec.ts:236`, an unmocked `/saads-steps` request that races; 8 of 8 pass alone, unrelated). Not shown in QA: the user approved it from the captures.
