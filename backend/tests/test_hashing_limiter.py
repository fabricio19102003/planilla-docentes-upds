"""The bcrypt threads of one process fit the CPUs its container may really use (student-first-access F12)."""
from __future__ import annotations

import pytest

from app.services import auth_service


@pytest.mark.parametrize("cpu_max,cpus", [
    ("150000 100000\n", 2), ("100000 100000", 1), ("50000 100000", 1), ("400000 100000", 4),
    ("max 100000", 8), ("", 8), (None, 8),
])
def test_the_cpu_quota_caps_the_threads(cpu_max, cpus):
    assert auth_service.usable_cpus(8, cpu_max) == cpus


def test_the_quota_never_adds_to_the_cpus_of_the_process():
    assert auth_service.usable_cpus(2, "800000 100000") == 2


def test_the_quota_is_read_from_the_cgroup_of_the_process(tmp_path):
    (tmp_path / "proc_cgroup").write_text("0::/app.scope\n")
    (tmp_path / "app.scope").mkdir()
    (tmp_path / "app.scope" / "cpu.max").write_text("150000 100000\n")

    assert auth_service.read_cpu_max(tmp_path / "proc_cgroup", tmp_path) == "150000 100000\n"
    assert auth_service.read_cpu_max(tmp_path / "missing", tmp_path) is None
