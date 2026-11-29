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
| T1 | S1 | inline, backend test-first | |
| T2 | S2, S3, S4 | inline, planner frontend + node tests | |
| T3 | S5, S6, S7, S8 | inline, teacher change frontend + node tests | |
| T4 | S9 | inline, copy pass planner + teacher change | |
| T5 | all | inline: full frontend checks, lint, build, backend suite | |

## Log

- **L1** (user): "hola, me gustaria que me ayudaras a revisar como podriamos mejorar el proceso de cambio docente para mejorar la UX del usuario. tambien necesito mejorar el modulo de creacion de horarios o planificador de horarios."
- **L2** (user): "ok perfecto entonces vamos primero con la primera tanda y luego le metemos a las demas correciones. ve cual rama es cooherente para trabajar o si gustas puedes crear otra. recuerda sincronizar el conocimiento en engram para que sepamos en el futuro todo lo que hemos hecho para este proyecto"
- **L3** (decision): the modules live on origin/master (#228), newer than `release-integration` (detached); new branch from origin/master.
- **L4** (evidence): overlap check `academic_management_service.py:432-443` selects only the id; test `test_academic_management.py:268` asserts only 409. Blockers carry `designation_id` (payroll ones None). Draft conflict keys are `draft:{block.id}`. `AppSettings.active_academic_period` exists; no periods-list endpoint. `AcademicManagementPage` tabs are uncontrolled (no `?tab=`).
- **L5** (batch 2 backlog): one-step teacher change that also replaces published schedule blocks; incoming-teacher clash/availability/load check in the preview; reason + undo + audit; bulk replace in the planner; duplicate/move blocks; split `SchedulePlannerPage.tsx`; single assignments query per draft (N+1 in `useScheduleAssignmentHistories`); design screens first.
