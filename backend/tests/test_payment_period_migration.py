"""Migration of the payment control to periods (payment-plantillas-by-period S1, S2)."""
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from tests.test_academic_records_migration import _config

REVISION = "e7a9c1d3f5b8"
PREVIOUS = "c5e7a9b1d3f6"
WINDOW = ("INSERT INTO reenrollment_windows (id, term_code, starts_on, ends_on, new_plantilla, previous_plantillas) "
          "VALUES (:id, :term, '2026-12-01', '2026-12-20', :new, :previous)")
CUOTA = ("INSERT INTO payment_portal_installments (codigo_cuota, plantilla, documento_normalizado, documento_original, "
         "monto, estado_reportado, ever_paid, first_seen_at, updated_at) "
         "VALUES ('C-1', 'MED SIN BECA', 'I1', 'I-1', 150, 'PAGADO', 1, '2026-12-01', '2026-12-01')")


def _columns(connection, table):
    return {c["name"]: c for c in sa.inspect(connection).get_columns(table)}


def _at_previous(tmp_path, monkeypatch, windows):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, PREVIOUS)
    engine.dispose()
    with engine.begin() as connection:
        for values in windows:
            connection.execute(sa.text(WINDOW), values)
        connection.execute(sa.text(CUOTA))
    engine.dispose()
    return engine, config


def test_the_payment_period_revision_is_the_single_head():
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    assert ScriptDirectory.from_config(config).get_heads() == [REVISION]


def test_upgrade_fills_the_window_periods_from_their_terms_and_adds_the_cuota_columns(tmp_path, monkeypatch):
    engine, config = _at_previous(tmp_path, monkeypatch, [
        {"id": 1, "term": "I/2027", "new": None, "previous": "[]"},
        {"id": 2, "term": "II/2026", "new": None, "previous": "[]"},
        {"id": 3, "term": "VER/2027", "new": None, "previous": "[]"},
    ])

    command.upgrade(config, REVISION)

    with engine.connect() as connection:
        windows = _columns(connection, "reenrollment_windows")
        assert {"payment_year", "payment_period"} <= set(windows)
        assert not {"new_plantilla", "previous_plantillas"} & set(windows)
        assert windows["payment_year"]["nullable"] and windows["payment_period"]["nullable"]
        assert connection.execute(sa.text(
            "SELECT id, payment_year, payment_period FROM reenrollment_windows ORDER BY id")).all() == [
            (1, 2027, 1), (2, 2026, 2), (3, None, None)]
        cuotas = _columns(connection, "payment_portal_installments")
        assert all(cuotas[name]["nullable"] for name in ("anio", "periodo", "numero_cuota"))
        assert connection.execute(sa.text(
            "SELECT codigo_cuota, anio, periodo, numero_cuota FROM payment_portal_installments")).all() == [
            ("C-1", None, None, None)]  # an old cuota keeps no period: the rule ignores it until it is imported again
    engine.dispose()


@pytest.mark.parametrize("new,previous", [("MED SIN BECA", "[]"), (None, '["MED SIN BECA"]')])
def test_upgrade_refuses_to_drop_configured_plantillas(tmp_path, monkeypatch, new, previous):
    engine, config = _at_previous(tmp_path, monkeypatch, [{"id": 1, "term": "I/2027", "new": new, "previous": previous}])

    with pytest.raises(RuntimeError, match="configured payment plantillas"):
        command.upgrade(config, REVISION)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == PREVIOUS
        assert "new_plantilla" in _columns(connection, "reenrollment_windows")
    engine.dispose()


def test_downgrade_requires_a_restore(tmp_path, monkeypatch):
    engine, config = _config(tmp_path, monkeypatch)
    command.upgrade(config, REVISION)
    engine.dispose()

    with pytest.raises(RuntimeError, match="Restore an explicitly approved backup"):
        command.downgrade(config, PREVIOUS)

    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT version_num FROM alembic_version")) == REVISION
    engine.dispose()
