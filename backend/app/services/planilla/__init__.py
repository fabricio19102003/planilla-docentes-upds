"""Payroll planilla generation, split by responsibility (Phase 1, S4).

``app.services.planilla_generator`` and ``app.services.practice_planilla_generator``
used to hold ~4,000 lines between them. They are now thin re-export shims over
this package, so every existing import (routers, operators, tests, including the
private ``_helper`` names) keeps working. Behaviour is byte-identical; it is
pinned by ``tests/test_phase1_planilla_golden.py`` and its recorded fixtures.

Layout, from the bottom of the import graph up:

* ``constants``      layout columns/rows, colors, borders, month and weekday names.
* ``dto``            ``PlanillaRow``, ``DetailRow``, ``MonthBlock``, ``PlanillaResult``,
                     ``PayrollDataError``...; ``practice_dto`` adds the practice result/error.
* ``periods``        payroll period resolution, designation contract window, month blocks.
* ``hours``          schedule expansion, day exclusions, payable base hours, daily-grid
                     reconciliation.
* ``amounts``        RC-IVA retention, override resolution/allocation, generation totals
                     and the calculation snapshot.
* ``row_calc``       the Payment Model C row calculation shared by both generators
                     (``AttendanceTally`` in, ``PlanillaRow`` out); ``source_rows`` holds
                     the source→row plumbing they share.
* ``theory_rows`` / ``practice_rows``
                     what is specific to each attendance source: biometric
                     ``AttendanceRecord`` vs manual ``PracticeAttendanceLog``.
* ``theory_coverage`` / ``practice_coverage``
                     refuse to pay slots without exactly one valid attendance record.
* ``excel_profile``  the wording and summary-column names that differ between the two
                     workbooks (``SheetProfile``); ``excel_styles``, ``excel_headers``,
                     ``excel_body`` and ``detail_sheet`` write the sheets.
* ``persistence``    saving the workbook file and upserting the ``*PlanillaOutput`` row.
* ``excel_mixin``    generator methods identical for both workbooks.
* ``theory`` / ``practice``
                     ``PlanillaGenerator`` and ``PracticePlanillaGenerator``: they only
                     orchestrate the modules above.

Design notes

* The generator classes keep every method the monolithic classes had
  (``_build_planilla_data``, ``_build_row``, ``_create_workbook``, ``_write_*``...)
  as thin delegates, because tests and operators call them and patch
  ``_build_planilla_data`` on the class. Orchestration still goes through ``self``.
* The two workbooks were copy-pasted writers; they now share one writer, and the
  few differences live in ``SheetProfile``. The column positions are unchanged.
* The two ``_build_row`` implementations shared ~80% of their lines; the shared
  steps (gap fill, exclusions, payable hours, retention, observations) are in
  ``row_calc`` and each generator only supplies its own attendance tally.
* Loggers keep the legacy names (``app.services.planilla_generator`` and
  ``app.services.practice_planilla_generator``) so existing log filters match.
* This package must not import ``app.services.planilla_generator`` or
  ``app.services.practice_planilla_generator``: they depend on it.
"""
