"""UX wave 1 (S1/S10): giving teachers de baja changes nothing in payroll, contracts or billing outputs.

The golden dataset of the planilla generators is generated twice from scratch, once with every teacher active and once
with every teacher (all of them have designations in the period) de baja, and every output is compared: workbooks,
salary reports, preview and stored details, persisted rows and snapshots.
"""
from __future__ import annotations

from pathlib import Path

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.database import Base
from app.models.teacher import Teacher
from app.services import contract_ledger_service as ledger
from tests.test_phase1_planilla_golden import SCENARIO_NAMES, _run_scenario, _scenarios, _seed
from tests.test_contract_ledger import contract_sources  # noqa: F401  (fixture reused as is)


def _fresh_session() -> tuple[Session, object]:
    engine = create_engine("sqlite:///:memory:")
    Base.metadata.create_all(engine)
    return sessionmaker(bind=engine)(), engine


@pytest.mark.parametrize("name", SCENARIO_NAMES)
def test_every_planilla_output_is_identical_with_all_teachers_de_baja(tmp_path: Path, name: str) -> None:
    outputs = []
    for inactive in (False, True):
        session, engine = _fresh_session()
        try:
            ids = _seed(session)
            if inactive:
                session.query(Teacher).update({Teacher.is_active: False})
                session.flush()
                assert session.query(Teacher).filter(Teacher.is_active.is_(True)).count() == 0
            folder = tmp_path / ("baja" if inactive else "alta")
            folder.mkdir()
            outputs.append(_run_scenario(session, folder, name, _scenarios(ids)[name]))
        finally:
            session.close()
            Base.metadata.drop_all(engine)
            engine.dispose()

    assert outputs[0] == outputs[1]


def test_the_contract_snapshot_of_a_teacher_de_baja_has_the_same_digest(db_session, contract_sources) -> None:  # noqa: F811
    teacher, _theory, _practice, _state = contract_sources
    kwargs = dict(teacher_ci=teacher.ci, academic_period="I/2026", department="Pando")
    active = ledger.build_contract_snapshot(db_session, **kwargs)

    teacher.is_active = False
    db_session.flush()
    de_baja = ledger.build_contract_snapshot(db_session, **kwargs)

    assert de_baja.digest == active.digest
    assert de_baja.canonical_payload() == active.canonical_payload()
