# Teacher change and schedule planner UX — batch 1 (quick wins)

First batch of UX fixes for "Cambiar docente" (Gestión académica) and the schedule planner. Structural work (one-step teacher change, incoming-teacher clash check, bulk replace, block duplicate/move, splitting the planner page) is batch 2 and later.
Branch `feat/teacher-change-planner-quick-wins` (worktree `planilla-docentes-upds-worktrees/teacher-change-planner-ux`, base origin/master 89091d8). No migration.

## Specs

- **S1 Overlap 409 names the clash.** Approved item: "Que el 409 diga con qué choca". Saving a block that overlaps another block of the same draft still returns 409, and `detail` names the conflicting block (subject code · group code, weekday, start–end) and whether the clash is the group, the classroom or both. Adjacent blocks stay allowed.
- **S2 Bolivia date in the planner.** Approved item: "Corregir la fecha en UTC". The planner's reference date and publication effective date default to today in Bolivia (`getTodayInBolivia`), not `new Date().toISOString()`.
- **S3 Clashes visible in the grid.** Approved item: "Marcar los choques en la grilla". The planner reads `/schedule-conflicts?source=draft&draft_id=…` for the selected draft and marks every block involved in a clash (teacher, group, classroom, split group) with a visible badge naming the clash, plus a summary with a link "Ver choques de este borrador" to the conflicts tab of Gestión académica (opens via `?tab=conflicts`).
- **S4 Blocks span their duration.** Approved item: "Que los bloques ocupen toda su duración". Each block is drawn from its exact start to its exact end in the weekly grid; blocks that overlap in time on the same day sit side by side, not on top of each other. 30-minute drop cells keep working.
- **S5 Period from a list.** Approved item: "Elegir el período de una lista". Cambiar docente picks the period from a select (active academic period from settings first, plus periods of the schedule drafts), defaulting to the active period instead of a hardcoded `II/2026`.
- **S6 Follow-up links after a change.** Approved item: "Agregar enlaces de seguimiento al resultado del cambio". The "Cambio aplicado" message links to Planilla (`/planilla`) and to the planner (`/schedule-planner`).
- **S7 Blockers grouped by designation.** (listed under "agrupar bloqueos por designación" in the review) The preview groups blockers under their designation (subject · semester · group); blockers without a designation go under "General".
- **S8 Impact table scrolls on mobile.** (review item "Envolver ImpactTable en scroll horizontal") The impact table scrolls horizontally inside its container on narrow screens.
- **S9 One voice.** Approved item: "Unificar el copy". Planner and teacher-change copy uses voseo, the convention of most of the app (informe UX 2026-10-16, item 17 "Mezcla de usted y voseo").

## Tasks

| ID | Specs | Route | Commit |
|----|-------|-------|--------|
| T1 | S1 | inline, backend test-first | 772619d |
| T2 | S2, S3, S4 | gentle-ai-worker (context backstop), planner frontend + node tests | 0c3f97a |
| T3 | S5, S6, S7, S8 | gentle-ai-worker (parallel with T2), teacher change frontend + node tests | ac126c2 |
| T4 | S9 | gentle-ai-worker, copy pass planner + bootstrap dialog | 388a2d7 |
| T5 | all | inline: full frontend checks, lint, build, backend suite | (checks only) |

## Log

- **L1** (user): "hola, me gustaria que me ayudaras a revisar como podriamos mejorar el proceso de cambio docente para mejorar la UX del usuario. tambien necesito mejorar el modulo de creacion de horarios o planificador de horarios."
- **L2** (user): "ok perfecto entonces vamos primero con la primera tanda y luego le metemos a las demas correciones. ve cual rama es cooherente para trabajar o si gustas puedes crear otra. recuerda sincronizar el conocimiento en engram para que sepamos en el futuro todo lo que hemos hecho para este proyecto"
- **L3** (decision): the modules live on origin/master (#228), newer than `release-integration` (detached); new branch from origin/master.
- **L4** (evidence): overlap check `academic_management_service.py:432-443` selects only the id; test `test_academic_management.py:268` asserts only 409. Blockers carry `designation_id` (payroll ones None). Draft conflict keys are `draft:{block.id}`. `AppSettings.active_academic_period` exists; no periods-list endpoint. `AcademicManagementPage` tabs are uncontrolled (no `?tab=`).
- **L5** (batch 2 backlog): one-step teacher change that also replaces published schedule blocks; incoming-teacher clash/availability/load check in the preview; reason + undo + audit; bulk replace in the planner; duplicate/move blocks; split `SchedulePlannerPage.tsx`; single assignments query per draft (N+1 in `useScheduleAssignmentHistories`); design screens first.
- **L6** (evidence): T1 RED (old message) → GREEN `test_academic_management.py` 12/12; the existing overlap assertion in `test_schedule_blocks_validate_grid_scope_capacity_hours_and_overlap` most likely hits the hours rule first, so the new test isolates group-only, classroom-only and both clashes with a second group/room and practice blocks.
- **L7** (evidence): T2 `blockLayout`, `clashesByBlock`, `conflictsLink` unit-tested (schedule-planner 18/18); Tabs of Gestión académica are now controlled by `?tab=`; conflicts section reads `period`, `source`, `draft`. T3 `periodOptions`, `groupBlockers` (teacher-change 9/9); base `Table` already scrolls, the table got `min-w-[40rem]`. T4 copy to voseo (schedule-planner 19/19). Not checked in a browser yet.
- **L8** (slice): 4 commits, ~594 authored lines, past the ~400 line slice; delivery shape (one PR or split backend/planner/teacher-change) decided when publishing.
- **L9** (backlog, copy): usted forms remain outside T4 surfaces: `DesignationBootstrapFields.tsx`, `DesignationAliasResolver.tsx`, `designationBootstrapState.ts`, `TeacherCombobox.tsx`, `SchedulesSection.tsx`, `DesignationLoadSection.tsx`, `ScheduleConflictsSection.tsx`, `AcademicManagementPage.tsx` (`check-designation-bootstrap.mjs:64-65` pins two of them).
- **L10** (T5 evidence): backend 1677 passed / 66 skipped; every frontend `test:*` node check green, lint rc 0, build rc 0. `test:e2e`: 81 passed, 14 skipped, 1 failed `e2e/chat.spec.ts:100` (admin inbox unread badge), which fails identically on origin/master 89091d8: pre-existing, unrelated.
- **L11** (delivery): user "ok si metele". Rebased to put the voseo commit with the planner (tree unchanged), split into a chain over `feat/planner-ux-tracker`: #229 `feat/planner-ux-01-overlap-errors` (772619d), #230 `feat/planner-ux-02-planner-grid` (0c3f97a, 388a2d7), #231 `feat/planner-ux-03-teacher-change` (ac126c2 + this doc). Tracker PR to master opens once the children land.
