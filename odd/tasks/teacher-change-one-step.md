# Teacher change in one step (batch 2)

"Cambiar docente" applies designations and published schedule blocks together, asks for a reason, checks the incoming teacher, keeps a history and can be undone. UI follows `design/teacher-change-one-step/03-tabla-primero-con-panel.html` (outer repo; 01 and 02 are alternatives).
Branch `feat/teacher-change-one-step` (worktree `planilla-docentes-upds-worktrees/teacher-change-one-step`, base master 781793e, Alembic head c8d0e2f4a6b9). Needs one migration: supervised deploy with external backup and a rehearsal on a production copy.

## Specs

- **S1 One step.** "Todo en un paso (recomendado)": applying the change ends/creates designations AND replaces the teacher in published schedule blocks from the change date, in one transaction. "Cortar la asignación (recomendado)": in the effective publication, each `AcademicSchedulePublishedAssignment` of the outgoing teacher that covers D gets `effective_to = D-1` and a new row for the incoming teacher starts at D (same block, original `effective_to`); attendance before D stays on the old row. Blocks are found with the same effective-publication rule payroll uses (`resolve_effective_schedule_slots`).
- **S2 Which blocks.** "Solo los de las designaciones (recomendado)": only published blocks whose (subject, group, semester) match a designation being changed are reassigned; other published blocks of the outgoing teacher are listed as a warning and left untouched.
- **S3 Future publications.** "Bloquear y avisar (recomendado)": if a publication of the same program and period has `effective_from > D`, the change is blocked with a blocker naming it (code `future_publication`).
- **S4 Reason.** "Obligatorio (recomendado)": request carries `reason` ∈ {`renuncia`, `licencia`, `reasignacion`, `otro`} and `note` (≤ 500 chars, required only when reason is `otro`, per the chosen design). Missing/invalid → 422, nothing stored.
- **S5 Incoming checks in the preview.** Preview shows, per designation, the incoming teacher's state against the published schedule after the change: teacher clash → blocker `incoming_clash` (names the clashing subject · group, day and time); block not covered by `TeacherAvailability` → warning `incoming_unavailable`; weekly load after the change above 40 h → warning `incoming_overload` with hours before/after. Warnings become objects `{code, message, designation_id}`.
- **S6 Preview contract.** Preview adds `published_blocks[]` (`published_assignment_id`, `publication_id`, `designation_id`, `weekday`, `start_time`, `end_time`, `subject`, `group_code`, `semester`, `classroom_code`, `activity_type`) and `incoming_load` (`hours_before`, `hours_after`, `threshold`). Apply returns `change_id` and `reassigned_assignment_ids` besides today's fields.
- **S7 History.** "Sí, con migración (recomendado)": new table `teacher_changes` (period, effective_from, outgoing/incoming ci, scope, reason, note, status `applied|reverted`, created_by/at, reverted_by/at, and the ids needed to undo: ended/created designation ids with the previous end date, ended/created published assignment ids with the previous `effective_to`). `GET /designation-changes?academic_period=` lists them newest first with teacher names, user, counts, status, `can_undo` and `undo_blocked_reason`.
- **S8 Undo.** "Hasta aprobar planilla (recomendado)": `POST /designation-changes/{id}/undo` restores the outgoing designations' end date and the published assignments' `effective_to`, deletes the created designations and published assignments, and marks the change `reverted` (audited). Refused with 409 + blockers when a payroll of a month from D is approved or its billing published, when the incoming teacher has attendance from D on the created designations/assignments, or when the change is already reverted; refused undo changes nothing.
- **S9 UI.** Cambiar docente follows artboard 03: table of the outgoing teacher's active designations with a per-row check state (bloqueo / aviso / sin observaciones), scope Todas / Solo una, reason + note, side panel with review (designations, published blocks, incoming checks grouped by designation, payroll impact, payrolls to regenerate) and two-step confirmation, success with links and "Deshacer" with its condition, and a history list. Narrow screens: rows become cards, the panel is full screen.
- **S10 Docs.** `docs/procesos/cambio-de-docente.md` describes the one-step flow, reason, undo rule and history.

## Tasks

| ID | Specs | Route | Commit |
|----|-------|-------|--------|
| T1 | S4, S7 | worker: migration + model + reason in request + history record on apply + list endpoint, tests | |
| T2 | S1, S2, S3, S5, S6 | worker (after T1): published reassignment, future-publication blocker, incoming checks, contract, tests | |
| T3 | S8 | worker (after T2): undo endpoint and rules, tests | |
| T4 | S9, S10 | worker (parallel, against the S6/S7/S8 contract): frontend per artboard 03 + node tests + docs | |
| T5 | all | gentle-ai-verify (items 1 data/migration, 3 payroll contract) + full suites + migration rehearsal on a production copy | |
| T6 | all | parent: PRs, supervised deploy with the user | |

## Log

- **L1** (user): "ok mergea y deploy y seguimos con la siguiente tanda".
- **L2** (user answers, batch 2): "Todo en un paso (recomendado)"; "Obligatorio (recomendado)"; "Hasta aprobar planilla (recomendado)"; "Sí, diseño primero (recomendado)".
- **L3** (user): "ok elijo la tabla primero con panel."
- **L4** (evidence): replace is draft-only (`academic_management_service.py:560,699`); publications are snapshots; payroll/attendance read `AcademicSchedulePublishedAssignment` through `effective_schedule_service`; attendance rows reference `published_schedule_assignment_id`; the only trace of a change today is an `ActivityLog` row; `_published_warnings` matches scopes by casefolded (subject, group, semester); new publications mid-month are blocked by `_retroactive_blockers`.
- **L5** (user answers): "Cortar la asignación (recomendado)"; "Solo los de las designaciones (recomendado)"; "Bloquear y avisar (recomendado)"; "Sí, con migración (recomendado)".
- **L6** (decision, parent): incoming clash = blocker; availability gap and > 40 h = warnings (the planner's own assign requires availability, but a mid-semester replacement must stay possible; the admin sees it).
- **L7** (verify, gentle-ai-verify): PASS S1-S8, S10; S9 structural (no browser). Payroll split on a mid-week published change has no gap and no double payment (theory and practice); undo restores every table exactly; refused undo leaves the database identical; migration upgrade on scratch PostgreSQL 18 with `compare_metadata` 0 diffs. Probes pinned in f176225. Advisories fixed: per-blocker advice and plain names (5a7bcea), undo lists the payrolls to regenerate and old blockers say dates in words (5e7cbdd, 73dfbc4). Backend suite 1745 passed / 67 skipped; frontend teacher-change 27/27.
- **L8** (rehearsal, production copy 2026-11-29): read-only `pg_dump` of production (PostgreSQL 16.6, 51 MB, Alembic c8d0e2f4a6b9) restored into a scratch postgres:16.6; `alembic upgrade head` c8d0e2f4a6b9 → d1f3a5c7e9b2 OK, `teacher_changes` empty; payroll fingerprint (`private-output/supervised-migration/fingerprint.py`) identical with origin/master code before and the branch after: period II/2026, slot_days 104665, slots_sha e37d1a9ade867c0c, oct_theory [470, 7793], oct_practice [33, 424]. Scratch container and dump removed.
