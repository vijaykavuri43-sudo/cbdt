"""Initialize test configuration before any test module imports the backend.

Individual modules historically set S3LM_DATA too late: another test might
already have imported config and frozen the real database path. Always use a
fresh suite-owned directory, including when pytest runs inside the live image.
"""

import os
import tempfile
from pathlib import Path

_suite_data = tempfile.TemporaryDirectory(prefix="s3lm-pytest-")
os.environ["S3LM_DATA"] = _suite_data.name
os.environ["S3LM_REFERENCE_ROOT"] = str(Path(_suite_data.name) / "no-references")
os.environ["S3LM_NO_AUTOSTART"] = "1"

# Freeze safe paths now, before module-level fixture code can import config.
from backend import config  # noqa: E402,F401
