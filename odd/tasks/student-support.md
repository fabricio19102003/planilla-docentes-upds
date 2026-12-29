# Support tickets for students

Branch `feat/student-support` from `origin/master` 5edafed (live). Students ask for help by ticket, with a conversation inside; who cannot enter asks from the login screen. The teachers' chat stays as it is.
Out of scope: recovery by email, WhatsApp, teachers, per-category teams.

## Specs
- H1 A ticket has one category, a subject, a conversation and a status: `nuevo`, `en_atencion`, `esperando` (waits for the student), `resuelto`. First categories: Acceso y contraseña; Documentos y migración; Consultas académicas; Pagos y becas.
- H2 A student with a session opens tickets, reads and answers them, attaches images or PDF (types, size and storage rules of the chat attachments, up to 3 per message), and may have up to 5 tickets not resolved. They see only their own tickets, never internal notes nor who else asked.
- H3 Before writing, the student sees the common answers of the category and says whether they solved it.
- H4 Staff work on one board for everybody (`TicketBoard`, Tablero / Tabla) with the four columns, filters by category, assignee and search, a count of new ones in the menu, internal notes and history. Who answers, moves or resolves takes the ticket (`reassign`); «Tomar» keeps its conflict check.
- H5 An answer of staff leaves the ticket `esperando`; «Responder y resolver» resolves it. An answer of the student brings it back to `en_atencion`, or to `nuevo` if nobody has it. A drop on `resuelto` or `esperando` opens the ticket, because the student has to read something; `nuevo` frees the assignee.
- H6 The student is told (portal notice and push, as the other notices) of every answer and of the closing. Two messages in a row are one unread notice.
- H7 A ticket `esperando` for 7 days closes by itself, with a message that says so and that it can be reopened. The student can reopen a resolved ticket during 30 days by answering; later they open a new one. The daily job is idempotent and its failure never holds the other jobs.
- H8 Staff edit the categories (name es and pt-BR, order, active) and the common answers (question and answer es, optional pt-BR, category, order, active). A category in use is deactivated, never deleted. Without pt-BR text the Spanish one is shown.
- H9 «No puedo entrar», on the login screen without a session: document, name, a phone or email to be reached (optional), what happens. No attachments. The answer is always the same, whether the document exists or not, and gives a tracking code once. With the code, on the same screen and without a session, they read the answers and reply. The code is random, long enough not to be guessed, stored hashed; the page never shows data that the person did not write, except the answers.
- H10 Against abuse of H9: a limit per address (a campus shares one: 30 per 10 minutes) and per document (3 not resolved), a honeypot, plain text only, and the same limits for reading by code. A flood never slows the rest of the portal.
- H11 In a ticket of H9 staff see whether the document belongs to a student and, if so, the phone on file, marked as the one to call; what the person wrote is shown apart as not verified. «Restablecer acceso» is offered there only after ticking «Confirmé su identidad llamando al teléfono registrado», which is recorded with who and when; it uses the existing reset. For a student who never entered it says that their birth date is their first password and links to the record, where it can be corrected.
- H12 A ticket of H9 never appears in the student's portal: nobody proved who wrote it.
- H13 Every staff action goes to the activity log, without the text of the conversation. Attachments are served only to staff and to the owner, never cached publicly.

## Tasks
- [ ] T1 [H1-H13] Backend: model, one migration on top of `a9c3e7f1b4d8`, services, API, job, nginx limits, notices.
- [ ] T2 [H1-H13] Frontend: portal «Ayuda», login «No puedo entrar», staff board and settings.
- [ ] T3 One independent verification with a time limit, centred on H9-H12.
- [ ] T4 Guide, QA cases, supervised operator.

## Contract
- Student, prefix `/api/student-portal/support`: `GET /categories` -> `[{id, name, answers: [{id, question, answer}]}]` (active, in the language of the request); `GET /tickets` -> `{items: [TicketRow], open_limit_reached}`; `POST /tickets` (multipart: `category_id, subject, body, files[]`) -> 201 Ticket; `GET /tickets/{id}` -> Ticket; `POST /tickets/{id}/messages` (multipart: `body, files[]`) -> Ticket; `POST /tickets/{id}/read`; `GET /attachments/{id}`; `GET /unread-count` -> `{count}`.
- TicketRow: `{id, category: {id, name}, subject, status, updated_at, unread: boolean}`. Ticket: TicketRow plus `created_at, can_reply, can_reopen, messages: [{id, from: "student"|"staff"|"system", body, created_at, attachments: [{id, name, content_type, size_bytes}]}]`. Staff names are not given to the student.
- Public, prefix `/api/public/support`: `GET /answers` -> answers of the access category; `POST /tickets {document_number, name, contact?, body, website}` (`website` is the honeypot) -> 201 `{code}`; `POST /lookup {code}` -> `{status, created_at, can_reply, messages: [{from, body, created_at}]}`; `POST /reply {code, body}` -> same. Wrong code: 404 with one text. Limits: 429 with a Spanish `detail`.
- Staff, prefix `/api/admin/support`: `GET /tickets` (`status, category_id, assignee, source: portal|public, search, page, page_size`), `GET /new-count` -> `{count}`, `GET /tickets/{id}` (Ticket plus `source, student: {id, full_name, document_number, phone, account_state}|null, public: {document_number, name, contact}|null, identity_confirmed: {by, at}|null, assignee, events, notes`), `POST /tickets/{id}/messages` (multipart: `body, files[], resolve: bool`), `POST /tickets/{id}/status {status}` (`nuevo|en_atencion`), `POST /tickets/{id}/notes {message}`, `PUT /tickets/{id}/assignee {user_id, expected_user_id?}`, `POST /tickets/{id}/confirm-identity`, `POST /tickets/{id}/reset-access`, `GET /attachments/{id}`; `GET|POST /categories`, `PUT /categories/{id}`; `GET|POST /answers`, `PUT|DELETE /answers/{id}`.
- Notice types `support_answered`, `support_closed`, url `/estudiante/ayuda?ticket=<id>`; staff deep link `/support?ticket=<id>`.

## Log
- L1 (user, 2026-12-29): «ok perfecto tambien necesito poder implementar un apartado de soporte asi como hay para los docentes cuando mandan mensaje a adminstraticion. pero en este caso que tambien sirva para estudiantes y que existan diferentes categorias por ejemplo pueden existir problemas al intentar ingresar al sistema y que no funcione su passwd y deseen cambiarla, pueden tener dudas o problemas con temas migratorios, pueden tener consultas academicas, etc. no se si es mejor usar el chat que se tiene en upds cobija o crear un modulo con tickets para el soporte?»
- L2 (user, answers): tickets, one board for all staff, the four categories; «no vamos a usar whatsapp»; «Si registro podra registrar respuestas a dudas comunes»; closing after 7 days with reopening: «correcto me parece bien»; identity confirmed by Registro calling the phone on file; no recovery by email.
- L3 (agent): limits (5 open tickets, 3 per document, 30 days to reopen) chosen as defaults; production sends no email.
