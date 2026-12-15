Feature: practice (assistential) contracts list only the teacher's official practice designations when they exist.
Branch feat/practice-contract-lines from master 1b73d1a. Context: private operator work in /home/pedro/projects/planilla-docuentes/odd/tasks/designacion-diciembre-II-2026.md (S11-S14) and designacion-dic-II-2026/contract-hours/report.md.

## Specs
- S1: User request: "ok ahora corrige lo de los contratos por favor" and, on the two teachers whose contracts still exceed the workbook, the user chose "Exactos al Excel (cambio en SIPAD)": «si el docente tiene designaciones de práctica, el contrato muestre solo esas materias con su carga oficial». When a teacher has at least one practice Designation (designation_type "practice", semester_hours > 0) in the contract's academic period, the practice lines of the contract snapshot are only those whose practice scope (practice_scope_key: subject without PRACTICA, group, semester number) matches one of those designations; practice lines from published blocks with no matching designation are left out of the snapshot, the PDF «Total Horas» table and the contract totals. Expected on production data after the private T6 operator: Pedro Parrado (CI …326) 240 h instead of 329 h; Nathaly Irigoyen (CI …812) 180 h instead of 222 h; the other 6 practice teachers unchanged (Mariana Melgar 240 h).
- S2: Teachers without practice designations keep today's behaviour exactly (calendar-hour practice lines from published blocks), and theory lines are unchanged for everyone.
- S3: Payroll (theory and practice planillas, billing) is not affected: the change is limited to contract snapshots/PDFs.
- S4: Already issued contract versions are immutable; the change only affects new versions (re-issue).

## Tasks
- T1 [S1-S4] Contract service change with tests (RED first) + docs if contract behaviour is documented. Route: worker. Commit: —
- T2 [S1-S4] Full backend suite, PR, merge, deploy. Route: parent.

## Log
- L1 (user, verbatim): "ok ahora corrige lo de los contratos por favor"
- L2 (user choice): "Exactos al Excel (cambio en SIPAD)" — "Modifico SIPAD para que, si el docente tiene designaciones de práctica, el contrato muestre solo esas materias con su carga oficial. Pedro 240 h, Nathaly 180 h. Lleva PR, pruebas y deploy (más tiempo)."
