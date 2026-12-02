# Contracts show official Spanish subject names

Contract lines built from published schedules take the subject name from the official catalog (by subject id/code), never from the name copied into the publication, so no English name reaches a contract. Then a corrective amendment is issued for the affected teachers.
Branch `fix/contract-subject-names` (worktree `planilla-docentes-upds-worktrees/contract-subject-names`, base master 70186af). No migration expected.

## Specs

- **S1 Catalog name.** User: "no quiero ver nada en ingles en los contratos, eso esta mal". Chosen: "Contrato usa el catálogo (recomendado)". New contract lines from a published block use `academic_subjects.name` of the block's `source_subject_id` (fallback: the block's snapshot name only if the subject no longer exists). Published history is not rewritten. Legacy (designation) lines keep the designation subject.
- **S2 Same subject, one name.** Lines of the same subject coming from different publications (e.g. "Surgery I" 20/08–20/09 and "Introducción a la Cirugía I" from 21/09, both CIR 0300) carry the same label, so the PDF groups them as one subject; hours, rates, dates and amounts are unchanged.
- **S3 Corrective amendment possible.** Chosen: "Emitir adenda corregida (recomendado)". For a teacher whose last issued contract has lines with the old English label, issuing again produces a new amendment whose only differences are the labels (same hours, rates, dates, totals); issued documents are never edited. Amendment diffs must not treat a label-only change as removing and adding paid lines in a way that changes amounts.
- **S4 Guard.** A test fails if a contract would be issued with a subject label that differs from the catalog name of its subject (covers the English snapshot case).
- **S5 Affected in production (evidence).** Publications 1, 2, 3 (historical assistential imports, 2026-08-20 and 2026-09-02) have snapshot names "Surgery I" (CIR 0300 → "Introducción a la Cirugía I"), "Surgery II" (CIR 0400 → "Introducción a la Cirugía II"), "Anatomy I" (MRF 0100 → "Anatomía Humana I"), "Anatomy II" (MRF 0200 → "Anatomía Humana II"). Teachers with those labels in issued contracts: 4211735 Emily Juana Prado Galindo (latest 466), 1766454 Juan Manuel Mejido Flores (255), 7931303 Kenya Adriana Barriga Rios (259), 4207848 Marien Rashell Melena Nosa (285), 6152812 Nathaly Irigoyen Shimokawa (291), 5708326 Pedro Alejandro Parrado Franco (296), 17660498 Rodolfo Martínez Casanova (310).

## Tasks

| ID | Specs | Route | Commit |
|----|-------|-------|--------|
| T1 | S1-S4 | worker: contract ledger label source, amendment diff, PDF grouping, tests | |
| T2 | all | verify (item 1 legal documents/amounts, item 3 shared ledger code) + rehearsal of the 7 amendments on a production copy | |
| T3 | S3, S5 | parent: PR, deploy (agent deployer), issue the 7 amendments with the user | |

## Log

- **L1** (user): "ok lo que quiero que me ayudes a revisar y corregir es que en el contrato de la docente emily juana prado con ci 4211735 tiene un materia que esta en ingles y dice \"surgery I\" lo cual esta mal, no quiero ver nada en ingles en los contratos, eso esta mal."
- **L2** (evidence, production read-only): contract 466 (amendment 2, 2026-12-01) lines 9-16 "Surgery I" from published blocks 18-21/82-85 (publications 1 and 3); lines 1-8 "Introducción a la Cirugía I" from publications 5 and 7; date ranges do not overlap (no double payment). `contract_documents`/`contract_lines` have immutability triggers. Catalog `academic_subjects` is already Spanish. 128 of 1323 contract lines carry an English label. `contract_ledger_service.py:177` sets `subject_label=source.subject.strip()`; `:433` uses `subject_label.casefold()` in line identity; `contract_pdf.py:970` maps by `subject_label`.
- **L3** (user answers): "Contrato usa el catálogo (recomendado)"; "Emitir adenda corregida (recomendado)".
- **L4** (verify + rehearsal on a production copy, 2026-12-02): S1-S5 PASS. Base vs branch snapshot digests over all 162 II/2026 teachers: exactly the 7 S5 teachers change. Rehearsed `POST /api/contracts/issue/{ci}` (Pando, II/2026) for the 7: new amendments 467-473, idempotent replay, previous documents byte-identical, no English label left. Emily 466 → 467 is label-only (16 lines, totals 2800 / 13300 unchanged; PDF row "Introducción a la Cirugía I" 266 h). The other 6 were already out of date on base (publication of 2026-11-09 not yet in a contract), so their amendment also splits 4-5 lines at 2026-11-08/09; contract amount (term hours × rate) unchanged. 5 more teachers are out of date without English labels (4209302, 4216499, 5702000, 7899726, 8398789), untouched. Historical import guards (`historical_assistential_import.py:488,598`) only run in the one-time CLI, which refuses re-runs: no effect. Regression test a5d3260.
- **L5** (user): "Emitir las 7 igual (recomendado)".
