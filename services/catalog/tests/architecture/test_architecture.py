import subprocess
import sys
from pathlib import Path


def test_import_linter_contracts_hold() -> None:
    root = Path(__file__).resolve().parents[2]
    code = "from importlinter.cli import lint_imports_command as m; m()"
    result = subprocess.run(
        [sys.executable, "-c", code],
        cwd=root,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr
