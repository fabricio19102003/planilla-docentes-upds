"""Migration of the cédula de identidad: the back file columns and their checks (enrollment-order S1).

Runs on SQLite, and also on PostgreSQL when ``IDENTITY_DOCUMENTS_TEST_POSTGRES_URL`` names a disposable database.
"""
import os
from datetime import datetime
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.config import Config
from alembic.script import ScriptDirectory

from app.config import settings
from app.database import Base
from app.models.academic_records import Student

REVISION = "a1c3e5f7b9d2"
PREVIOUS = "f7a9c1e3b5d8"
TABLE = "student_migration_submissions"
NEW_COLUMNS = {"back_file_path", "back_original_name", "back_content_type", "back_size_bytes"}
URL_VARIABLE = "IDENTITY_DOCUMENTS_TEST_POSTGRES_URL"
STATUSES = ("en_revision", "aprobado", "rechazado")


def _config(url, monkeypatch):
    backend = Path(__file__).parents[1]
    config = Config(str(backend / "alembic.ini"))
    config.set_main_option("script_location", str(backend / "alembic"))
    config.set_main_option("sqlalchemy.url", url)
    monkeypatch.setattr(settings, "DATABASE_URL", url)
    return config


@pytest.fixture(params=["sqlite", "postgresql"])
def database(request, tmp_path, monkeypatch):
    if request.param == "sqlite":
        url = f"sqlite:///{tmp_path / 'identity-documents.sqlite'}"
    else:
        url = os.getenv(URL_VARIABLE)
        if not url:
            pytest.skip(f"{URL_VARIABLE} is not configured")
        parsed = sa.engine.make_url(url)
        if parsed.get_backend_name() != "postgresql" or "test" not in (parsed.database or ""):
            pytest.fail(f"{URL_VARIABLE} must target a dedicated PostgreSQL test database")
    engine = sa.create_engine(url)
    if request.param == "postgresql":
        with engine.begin() as connection:
            connection.execute(sa.text("DROP SCHEMA public CASCADE"))
            connection.execute(sa.text("CREATE SCHEMA public"))
    yield engine, _config(url, monkeypatch)
    engine.dispose()


def _student(connection, identifier):
    connection.execute(Student.__table__.insert().values(
        id=identifier, document_number=f"MIG-{identifier}", document_type="CI", first_names="Ana",
        last_names="Rojas", is_foreign=True))


def _insert(connection, identifier, status, alternative="visto_fronterizo", **back):
    values = {"id": identifier, "student_id": identifier, "alternative": alternative, "file_path": "x/x.png",
              "original_name": "x.png", "content_type": "image/png", "size_bytes": 1, "status": status,
              "created_at": datetime(2026, 12, 1), **back}
    columns = ", ".join(values)
    connection.execute(sa.text(
        f"INSERT INTO {TABLE} ({columns}) VALUES ({', '.join(f':{name}' for name in values)})"), values)


BACK = {"back_file_path": "x/b.png", "back_original_name": "b.png", "back_content_type": "image/png",
        "back_size_bytes": 1}


def _seed(engine):
    with engine.begin() as connection:
        for identifier, status in enumerate(STATUSES, start=1):
            _student(connection, identifier)
            _insert(connection, identifier, status)
        for identifier in range(4, 9):
            _student(connection, identifier)
        connection.execute(sa.text(
            "INSERT INTO student_migration_tickets (submission_id, status, origin, reasons, opened_at) "
            "VALUES (1, 'abierto', 'reapertura', '[]', '2026-12-01 08:00:00')"))


def _columns(engine):
    return {column["name"] for column in sa.inspect(engine).get_columns(TABLE)}


def _refused(engine, *args, **kwargs):
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            _insert(connection, *args, **kwargs)


def _statement(engine, sql):
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            connection.execute(sa.text(sql))


def _assert_kept_protections(engine):
    """What the earlier revisions protect: one in review per student, the status and the decision source."""
    _refused(engine, 4, "otro")
    _statement(engine, f"UPDATE {TABLE} SET decision_source = 'otro' WHERE id = 2")
    with pytest.raises(sa.exc.IntegrityError):
        with engine.begin() as connection:
            _insert(connection, 4, "en_revision")
            connection.execute(sa.text(f"UPDATE {TABLE} SET student_id = 1 WHERE id = 4"))
    with engine.connect() as connection:
        assert connection.scalar(sa.text("SELECT count(*) FROM student_migration_tickets")) == 1


def _rows(engine):
    with engine.connect() as connection:
        return connection.execute(sa.text(f"SELECT id, alternative, status FROM {TABLE} ORDER BY id")).all()


def _version(engine):
    with engine.connect() as connection:
        return connection.scalar(sa.text("SELECT version_num FROM alembic_version"))


MIGRATORY_ROWS = [(n, "visto_fronterizo", status) for n, status in enumerate(STATUSES, start=1)]


def test_the_upgrade_keeps_the_rows_and_protects_the_back_file(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    _seed(engine)

    command.upgrade(config, REVISION)

    assert NEW_COLUMNS <= _columns(engine)
    assert _rows(engine) == MIGRATORY_ROWS
    _refused(engine, 4, "en_revision", "cedula_identidad")
    _refused(engine, 4, "en_revision", "cedula_identidad", **{**BACK, "back_size_bytes": None})
    _refused(engine, 4, "en_revision", "constancia_tramite", **BACK)
    _refused(engine, 4, "en_revision", "visto_fronterizo", back_file_path="x/b.png")
    _refused(engine, 4, "en_revision", "pasaporte")
    _assert_kept_protections(engine)
    with engine.begin() as connection:
        _insert(connection, 5, "en_revision", "cedula_identidad", **BACK)


def test_the_downgrade_refuses_while_there_are_cedulas(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    _seed(engine)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        _insert(connection, 5, "aprobado", "cedula_identidad", **BACK)

    with pytest.raises(RuntimeError, match="1 cédula or two-sided"):
        command.downgrade(config, PREVIOUS)

    assert _version(engine) == REVISION and NEW_COLUMNS <= _columns(engine)
    assert _rows(engine) == [*MIGRATORY_ROWS, (5, "cedula_identidad", "aprobado")]


@pytest.mark.parametrize("alternative", ["visto_fronterizo", "documento_mercosur"])
def test_one_sided_rows_of_two_sided_documents_survive_up_down_and_up(database, alternative):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        for identifier, status in enumerate(STATUSES, start=1):
            _student(connection, identifier)
            _insert(connection, identifier, status, alternative)
    expected = [(n, alternative, status) for n, status in enumerate(STATUSES, start=1)]

    for move, revision in ((command.upgrade, REVISION), (command.downgrade, PREVIOUS), (command.upgrade, REVISION)):
        move(config, revision)
        assert _rows(engine) == expected

    with engine.begin() as connection:
        _student(connection, 9)
        _insert(connection, 9, "en_revision", alternative, **BACK)


def test_the_downgrade_refuses_while_a_migratory_document_has_a_back(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    _seed(engine)
    command.upgrade(config, REVISION)
    with engine.begin() as connection:
        _insert(connection, 5, "aprobado", "documento_mercosur", **BACK)

    with pytest.raises(RuntimeError, match="1 cédula or two-sided"):
        command.downgrade(config, PREVIOUS)

    assert _version(engine) == REVISION and NEW_COLUMNS <= _columns(engine)


def test_the_migration_and_the_model_hold_the_same_rule():
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    migration = ScriptDirectory.from_config(config).get_revision(REVISION).module
    (check,) = (constraint for constraint in Base.metadata.tables[TABLE].constraints
                if constraint.name == migration.BACK_CHECK)

    assert str(check.sqltext) == migration.BACK_CONDITION


def test_the_downgrade_without_cedulas_keeps_the_migratory_rows_and_upgrades_again(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    _seed(engine)
    command.upgrade(config, REVISION)

    command.downgrade(config, PREVIOUS)

    assert not NEW_COLUMNS & _columns(engine)
    assert _rows(engine) == MIGRATORY_ROWS
    _refused(engine, 4, "en_revision", "cedula_identidad")
    _assert_kept_protections(engine)

    command.upgrade(config, REVISION)
    assert _rows(engine) == MIGRATORY_ROWS
    _assert_kept_protections(engine)


def test_the_upgrade_adopts_the_schema_created_from_the_models(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        for table in ("student_migration_verifications", "student_migration_tickets", TABLE):
            connection.execute(sa.text(f"DROP TABLE {table}"))
    Base.metadata.create_all(engine)

    command.upgrade(config, REVISION)

    assert NEW_COLUMNS <= _columns(engine)
    with engine.begin() as connection:
        _student(connection, 1)
    _refused(engine, 1, "en_revision", "cedula_identidad")


def test_the_upgrade_refuses_an_incompatible_pre_existing_column(database):
    engine, config = database
    command.upgrade(config, PREVIOUS)
    with engine.begin() as connection:
        connection.execute(sa.text(f"ALTER TABLE {TABLE} ADD COLUMN back_size_bytes VARCHAR(5)"))

    with pytest.raises(RuntimeError, match=f"Incompatible pre-existing {TABLE}.back_size_bytes"):
        command.upgrade(config, REVISION)


def test_the_revision_follows_the_previous_head():
    config = Config(str(Path(__file__).parents[1] / "alembic.ini"))
    config.set_main_option("script_location", str(Path(__file__).parents[1] / "alembic"))
    scripts = ScriptDirectory.from_config(config)
    (head,) = scripts.get_heads()  # later revisions move the head; this one stays in its history
    assert scripts.get_revision(REVISION).down_revision == PREVIOUS
    assert REVISION in {item.revision for item in scripts.walk_revisions(base="base", head=head)}
