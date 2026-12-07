# Payment control by period with every plantilla

Make the re-enrollment payment gate work with the real payment-portal reports: one plantilla per scholarship category, the period in `Año`/`Periodo`.
Branch `feat/payment-plantillas-by-period` from `origin/master` 20ea4b9. Delivery: single PR unless it grows past ~400 lines (then ask-on-risk). Runner: backend pytest, frontend node scripts. Engram mirror: `odd/payment-plantillas-by-period/tasks`.

## Specs

- **S1 · Read the period and the cuota number.** The report also needs the columns `Año`, `Periodo` and `Cuota` (real
  exports have them: `2026`, `2`, `Cuota 1`). A missing one refuses the file like the other required columns
  («Al reporte le falta la columna «Año»»). Row errors: «Año inválido» (not a 4-digit year), «Periodo inválido» (not a
  number 1-9), «Cuota inválida» (not `Cuota N` with N ≥ 1). Every import stores them per cuota and updates them when they change.
- **S2 · The window has a payment period.** Each window has a payment year and period, filled from its term when it is
  created (`I/2027` → 2027 / 1, `II/2026` → 2026 / 2) and editable by an admin (`PUT /windows/{id}/payment-config`
  with `{"year": 2026, "period": 2}`, logged). The plantilla-name configuration (`new_plantilla`, `previous_plantillas`)
  goes away; the migration refuses to drop it if any window had a plantilla configured.
- **S3 · The rule (user, L2: «Toda plantilla del período»).** A student is *al día* for a window when:
  every plantilla of the window's period in which the student has a live cuota (not annulled, or ever paid) has its
  `Cuota 1` paid; and no cuota of an earlier period is `VENCIDO` without ever having been paid. Reasons, in this order:
  «Sin cuotas del período 2026/2 en el reporte de pagos» (no live plantilla in the period), «Cuota 1 de MED SIN BECA sin
  pagar» (one per plantilla, alphabetical), «2 cuota(s) vencida(s) en MED SIN BECA (2026/1)» (one per earlier
  plantilla and period). REPROBADA and ROTACIÓN plantillas count like any other.
- **S4 · Manual review without noise.** Annulled cuotas that never paid are listed for manual review only when they belong
  to the window's period and to a plantilla where the student still has a live cuota. A plantilla annulled as a whole
  (students moved to another category, e.g. `MEDICINA 20 OFF DIFERENCIADO`) is not listed.
- **S5 · Not controlled yet.** Status `sin_configurar` (no block reason beyond its own message) when the window has no
  payment period («Configurá el período de pago de la ventana antes de completar rematrículas») or no report was ever
  imported («Importá el reporte del portal de pagos antes de completar rematrículas»); completing is refused with that message.
- **S6 · UI and docs.** The payment card shows and edits the year and period (no plantilla names); inbox, detail, student
  view, Excel export and `docs/procesos/gestion-estudiantil.md` use the new texts.

## Tasks

- T1 · S1-S5 · inline · parser columns, model + migration, rule, window period, completion gate, tests · commit: 6c16d16 ✓
- T2 · S6 · inline · payment card, state texts, frontend checks, process docs · commit: 91ea32d ✓
- T3 · all · inline · QA II/2026 on a local copy with the real exports (part B of L2) · evidence: L5-L7 ✓

## Log

- L1 (2026-12-07, user): "los excel de las plantillas de pagos se encuentran en esta ruta "/home/pedro/Documentos/UPDS/DATA/Finanzas/Deudores". ahora mi intencion es poder en el entorno QA simular la rematricula del II/2026 ya que tenemos esa informacion como por ejemplo los horarios para las materias ya que se encuentran cargados en SIPAD."
- L2 (2026-12-07, user answers): payment rule «Toda plantilla del período» (cuota 1 of every plantilla of the period with
  live cuotas, including ROTACIÓN); plan «Sí, A y después B» (code change first, then QA II/2026, PR/deploy after QA with OK).
- L3 (evidence): 9 real II/2026 exports, all `Año` 2026 / `Periodo` 2, 7 categories + 3 REPROBADA + ROT; 2627/2630
  documents match SIPAD students with the current normalization; codes unique across files; 895 students with 2 live plantillas.
  Eligibility uses the last term of the history, so QA II/2026 must drop the II/2026 records of the local copy.
- L4 (T1/T2 evidence): RED 54 failing -> GREEN; payment suites 100 passed; related suites 498 passed after updating the
  activity-log expectation (the window period now comes from the term, no config call); frontend tsc 0, lint, build and
  every test:* script pass. Migration chain c8d0e2f4a6b9 -> e7a9c1d3f5b8 ran on a PostgreSQL copy of production data.
- L5 (T3 QA II/2026, local copy of the 11-17 backup): 9 real exports imported (28,013 cuotas, none refused). Of the 2450
  students who really took II/2026: 1679 al día, 771 blocked (354 without live 2026/2 cuotas — 335 all annulled, 328 of
  them in MEDICINA 20 OFF DIFERENCIADO; 197 Cuota 1 DESAFIO, 107 ROT, 91 SIN BECA, 49 REPROBADA1, 13 Fundador unpaid).
  Of the 781 who did not take II/2026, 780 blocked. Open question for Finanzas: the replacement plantilla of 20 OFF.
- L6 (2026-12-07, user): "para esos 328 estudiantes si tienen otra plantilla a la que esten suscritos mantenlas con las otroas, lo que ocurrio es que se suscribireron a esos estudiantes por error a la de 20 off difereciado y por eso se le anulo las cuotas". Raw Excel check: of 2581 students with 20 OFF, 2162 have another live plantilla (already evaluated with it; S4 ignores the fully annulled 20 OFF), 248 have other plantillas also fully annulled, 171 only 20 OFF. No code change: the 328 enrolled-but-blocked have no live cuota in the exports (question for Finanzas).
- L7 (QA findings beyond the gate): browser flow on the copy OK (al día completed; Cuota 1 DESAFIO and "Sin cuotas" blocked with their reasons; card shows Año 2026 · Periodo 2), 0 errors. II/2026 published schedules only cover semesters 1-4 (31 of 59 groups ready). SIPAD scholarship vs Finanzas tuition plantilla disagree (873 SIPAD Fundador are Desafío in Finanzas; Finanzas Fundador min average 64.89, so Fundador is not only average > 64). II/2026 cuota amounts are 1500/1200/750 vs SIPAD's 1600/1300/850. Full backend suite with PostgreSQL: 2016 passed, 31 skipped.
