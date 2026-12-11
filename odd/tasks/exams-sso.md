# Exams SSO: SIPAD issues tickets for the exam system

Staff and students sign in to SIPAD; from there they open the exam system, which trusts a short-lived ticket signed by SIPAD instead of its own passwords. Two repositories: SIPAD (`planilla-docentes-upds`, branch `feat/exams-sso`, worktree `planilla-docentes-upds-worktrees/exams-sso`, base master 9df753e) issues the ticket; examenes-upds (branch `feat/sipad-sso` on top of `fix/import-export-hardening`) consumes it. This file is the shared contract; the SIPAD worktree keeps a copy at `odd/tasks/exams-sso.md`.

## Specs

- **S1 Ticket contract.** A JWT signed by SIPAD with **ES256** (P-256). Claims: `iss` "sipad", `aud` "examenes-upds", `iat`, `exp` = `iat` + 60 s, `jti` (uuid4), `kind` "staff" | "student".
  - staff: `sub` "user:<id>", `sipad_user_id` (int), `ci`, `name`, `email` (string or null), `role` "admin" | "docente".
  - student: `sub` "student:<id>", `sipad_student_id` (int), `document_number`, `name`, `email` (the student's academic email, string or null).
  SIPAD holds the private key (`EXAMS_SSO_PRIVATE_KEY`, PEM) and the exam system's public URL (`EXAMS_BASE_URL`); the exam system holds only the public key (`SIPAD_SSO_PUBLIC_KEY`, PEM) and SIPAD's public URL (`SIPAD_BASE_URL`). A staff JWT of either system is never accepted as a ticket.
- **S2 SIPAD issues tickets.** `POST /api/integrations/exams/handoff` for logged-in staff (admin or docente; the existing guards already refuse inactive users and `must_change_password`) and `POST /api/student-portal/exams/handoff` for logged-in students (student portal token). Both answer `{"url": "<EXAMS_BASE_URL>/sso#ticket=<jwt>"}` (the ticket travels in the URL fragment so it never reaches server logs); 503 with a plain message when the integration is not configured. Staff handoffs are written to the activity log.
- **S3 SIPAD entry points.** A visible "Exámenes" entry in the admin navigation, in the teacher area and in the student portal; clicking it calls the handoff and navigates to the returned URL. Routes `/examenes` (staff) and `/estudiante/examenes` (student) do the same on load, so the exam system's "Ingresar con SIPAD" button can send people there; without a SIPAD session they go through SIPAD's normal login and come back.
- **S4 The exam system accepts tickets.** Page `/sso` reads the fragment and posts it to `POST /api/auth/sso`, which verifies signature, `iss`, `aud`, `exp` (30 s clock tolerance) and single use of `jti` (stored until it expires; replays → 401), then:
  - staff: creates or updates the local user linked by `sipad_user_id` (name, email, ci) and starts the staff session (`edutest_session`, at most 8 h);
  - student: starts a student identity session (new cookie, distinct audience, at most 8 h) and goes to `/examen`.
  Invalid/expired/replayed ticket → 401 with "El acceso expiró. Volvé a ingresar desde SIPAD." style plain message (neutral Spanish) and a button back to SIPAD.
- **S5 Roles.** User: "SIPAD + roles extra en exámenes": "SIPAD manda admin/docente/alumno, pero un SUPERADMIN puede asignar DIRECTOR o SUPERVISOR dentro de exámenes a usuarios que vienen de SIPAD." SIPAD admin → SUPERADMIN; SIPAD docente → PROFESOR unless a SUPERADMIN assigned DIRECTOR or SUPERVISOR to that user in the exam system (kept across logins); SIPAD student → exam taker. The role from SIPAD is re-applied on every login. A user deactivated in the exam system stays blocked even with a valid ticket. Sessions keep the batch 1 rule: every request reloads the local user.
- **S6 No local passwords.** User: "Solo SIPAD + emergencia (recomendado)": "Se quita el formulario. Para emergencias (SIPAD caído) queda un comando de terminal que genera un acceso de un solo uso para un SUPERADMIN." The email/password login route and form are removed (the page shows "Ingresar con SIPAD"); user management no longer handles passwords; `npm run emergency-access -- <email>` prints a one-time link valid 10 minutes for an active SUPERADMIN (refuses anyone else), and its use is logged.
- **S7 Students through SIPAD.** User: "Personal y alumnos ahora". A student must hold a student identity session to verify an exam: VERIFY (exam code + PIN, batch 1 rules unchanged) also requires that the enrolment belongs to that student — its identifier equals the student's `document_number` (normalized: trimmed, case-insensitive, without dots/dashes/spaces) or the student's SIPAD email (case-insensitive) — otherwise 403 "Este examen no está asignado a su cuenta." Enrolment import accepts the document number (CI) column; the template is updated.

## Tasks

| ID | Specs | Repo / route | Commit |
|----|-------|--------------|--------|
| T1 | S1, S2, S3 | SIPAD worker on `feat/exams-sso` (tests, plus `odd/tasks/exams-sso.md` copy) | |
| T2 | S1, S4, S5, S6 | examenes worker on `feat/sipad-sso` (after batch 2), PR5 | |
| T3 | S7 | examenes worker on top of T2, PR6 | |
| T4 | all | verify: both apps running locally, real tickets end to end | |
| T5 | all | parent: PRs (SIPAD + examenes), production keys and URLs with the user, deploys | |

## Log

- **L1** (user): "ok dale metele con esas tandas. lo del login hay que hacerlo que pase por SIPAD y ya luego una vez iniciada la sesion en SIPAD ahi si se pueda acceder al sistema de examenes"
- **L2** (user answers): students: "Personal y alumnos ahora"; roles: "hay que tratar de modificar como se inicia la sesion en el proyecto de examenes para que sipad comunique al sistema de examenes y el sistema de examenes sepa que el usuario posee las credenciales adecuadas por medio de sipad", then "SIPAD + roles extra en exámenes"; local login: "Solo SIPAD + emergencia (recomendado)".
- **L3** (decision, parent): asymmetric ES256 tickets (SIPAD never shares a secret; the exam system can verify but not mint), 60 s single-use, fragment transport, local 8 h sessions; the student PIN stays as the in-classroom control on top of the SIPAD identity; matching by document number or SIPAD email keeps existing email enrolments working.
- **L4** (evidence, SIPAD master 9df753e): staff `User` (ci, role admin|docente, `must_change_password`), JWT via python-jose; students `Student` (`document_number`, `academic_email`) with `StudentAccount` portal tokens (scope + `token_version`); router `student_portal.py`.
- **L7** (user): the flow is "login → own portal → Exámenes → exam system"; no post-login return path for students (S3 updated in the exam-system copy of this document).
- **L8** (verify T4, both apps connected, real logins): 54/54 probes, browser run of the three "Exámenes" entries; SIPAD frontend 76 test scripts, tsc, build, lint pass. SIPAD backend suite rerun by the parent on 62cbf93: 2157 passed, 67 skipped. Exam-system side published as registradorupds/examenes-upds PRs #5 (staff) and #6 (students).
