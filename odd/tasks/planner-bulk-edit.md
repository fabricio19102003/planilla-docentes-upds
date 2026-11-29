# Schedule planner bulk edit

Multi-select blocks in the planner grid with a contextual action bar: bulk teacher replace, duplicate / copy to other days, move and resize (drag plus keyboard and touch alternative) with a live clash preview, change classroom or teacher for several blocks, and undo. UI follows `design/schedule-planner-bulk-edit/01-seleccion-barra-contextual.html` (outer repo; 02 and 03 are alternatives).
Branch `feat/planner-bulk-edit` (worktree `planilla-docentes-upds-worktrees/planner-bulk-edit`, base master 781793e). No migration expected. Draft-only: publication flow is out of scope.

## Specs

- **S1 Selection and action bar.** Clicking a block selects it; Ctrl/Shift+click or a checkbox on the block adds to the selection; "Seleccionar todos los bloques de [docente]" is available. With a selection a bar shows the count and plain actions: Reemplazar docente, Cambiar aula, Duplicar, Copiar a otro día, Mover, Quitar selección. On tablets the bar sits at the bottom with 44 px targets.
- **S2 Bulk teacher replace.** "reemplazar a X en todos sus bloques de este borrador desde una fecha": a review dialog lists each selected block with its result for the incoming teacher (sin problemas / choque naming the clashing block / fuera de disponibilidad) and the weekly load before → after vs 40 h; blocks with a problem are unchecked by default; applying replaces the checked blocks in one transaction (all or nothing). Backend `POST /schedule-drafts/{id}/assignments/bulk-replace` `{effective_from, to_teacher_ci, block_ids, dry_run}` → `{items:[{block_id, ok, problems:[{code, message}], replaced_assignment_id, created_assignment_id}], load:{teacher_ci, hours_before, hours_after, threshold}}`; apply with any not-ok item → 409 with the items and nothing changed.
- **S3 Move and resize keep the teacher.** User: "Permitirlo conservando al docente (recomendado)". Editing weekday/time/duration/classroom of a block with assignments is allowed when every assignment that is current or future on the reference date keeps its teacher available and without clashes in the new slot; otherwise 409 with a plain message naming the teacher and the clash. Past intervals are not re-validated. Drag inside the grid moves (and the bottom edge resizes) in 5-minute steps; the non-drag alternative is a "Mover" dialog with day / start / end fields reachable by keyboard and touch. While dragging, the target shows a live clash preview computed client-side (same group or classroom overlap, hours cap, teacher clash) mirroring the backend rules.
- **S4 Duplicate and copy to other days.** User: "Explicar y ofrecer otro grupo (recomendado)". Duplicate / "Copiar a otro día" is offered only when the activity still has hours left; otherwise the action explains in plain words ("Anatomía Humana I · M-1 ya tiene sus 4 h semanales de teoría en el horario.") and offers "Copiar a otro grupo" (same semester groups) or "Mover en vez de copiar". Copies keep the teacher when available in the new slot (else they are created without teacher and the result says so). Batch copies report per day what was created and what failed and why.
- **S5 Bulk classroom / batch edits.** `POST /schedule-drafts/{id}/blocks/batch` `{creates:[{payload, teacher_ci?, effective_from?}], updates:[{id, payload}], deletes:[id], dry_run}` → `{items:[{kind, index, block_id, ok, message}], blocks:[...]}` all-or-nothing; used for Cambiar aula (updates), Copiar a otro día / Duplicar (creates) and undo.
- **S6 Undo.** Every bulk action shows a toast "N bloques actualizados · Deshacer" for at least 10 s; undo applies the inverse in one request (batch inverse for block edits; `POST /schedule-drafts/{id}/assignments/bulk-revert {created_assignment_ids}` restores the replaced assignments' previous end and deletes the created ones). Undo failures explain why.
- **S7 One assignments query.** `GET /schedule-drafts/{id}/assignments` returns every assignment of the draft with `block_id` and `teacher_name`; the page uses it instead of one request per block.
- **S8 For non-technical users.** User: "siempre pensando en hacer las features lo mas intuitivas posibles para usuarios no tecnicos por favor". Plain Spanish (voseo), no codes/ids/jargon, one obvious primary action, consequences stated in words, every refusal says why and what to do next, keyboard shortcuts optional (never the only path).

## Tasks

| ID | Specs | Route | Commit |
|----|-------|-------|--------|
| T1 | S2, S3, S5, S6, S7 backend | worker: endpoints, relaxed edit rule, tests | |
| T2 | S1-S8 frontend | worker (parallel, against the contract): split the planner page into components, selection, action bar, dialogs, drag move/resize, live preview, undo toast, node tests | |
| T3 | all | verify + full suites; browser check | |
| T4 | all | parent: PRs, deploy (agent deployer, no migration) | |

## Log

- **L1** (user): "ok elijo el de seleccion multiple mas barra de acciones contextuales. siempre pensando en hacer las features lo mas intuitivas posibles para usuarios no tecnicos por favor"
- **L2** (evidence): block PUT is a full replace; `save_schedule_block`/delete refuse blocks with assignment history (`academic_management_service.py:484-490,531-537`); hours cap per (offering, group, activity) (`:415-428`) makes most duplicates fail; no bulk endpoints; each assignment endpoint commits; `useScheduleAssignmentHistories` is N+1; no planner e2e spec; `/schedule-conflicts` tolerates ≤5 min overlaps while the block API rejects any strict overlap (preview mirrors the API).
- **L3** (user answers): "Permitirlo conservando al docente (recomendado)"; "Explicar y ofrecer otro grupo (recomendado)".
