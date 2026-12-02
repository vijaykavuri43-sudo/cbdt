"""Shared collector state across uvicorn workers (status-consistency fix).

Only the lock-owner worker runs the collector. The HTTP-only worker used to
publish its idle placeholder, so /api/status alternated between live-polling
and idle. The owner now publishes collector-state.json and every worker serves
that fresh snapshot.
"""

import json
import tempfile
import time
import unittest
from pathlib import Path

from .collector import Collector


class CollectorStateTests(unittest.TestCase):
    def setUp(self):
        self.collector = Collector(None)
        self._tmp = tempfile.TemporaryDirectory()
        self.collector._state_path = Path(self._tmp.name) / "collector-state.json"

    def tearDown(self):
        self._tmp.cleanup()

    def _write(self, payload: dict):
        self.collector._state_path.write_text(json.dumps(payload), encoding="utf-8")

    def test_live_state_is_shared_without_internal_timestamp(self):
        self._write(
            {
                "phase": "live-polling",
                "sweep_done": True,
                "objects_total": 760593,
                "bucket_live": True,
                "last_poll_utc": "2026-12-02T07:00:30Z",
                "updated_epoch": time.time(),
            }
        )
        got = self.collector.published_state()
        self.assertEqual(got["phase"], "live-polling")
        self.assertEqual(got["objects_total"], 760593)
        self.assertTrue(got["bucket_live"])
        self.assertNotIn("updated_epoch", got)

    def test_idle_state_is_not_published_as_live(self):
        self._write({"phase": "idle", "objects_total": 0, "updated_epoch": time.time()})
        self.assertEqual(self.collector.published_state(), {})

    def test_stale_state_is_ignored(self):
        self._write(
            {
                "phase": "live-polling",
                "objects_total": 1,
                "updated_epoch": time.time() - 600,
            }
        )
        self.assertEqual(self.collector.published_state(), {})

    def test_missing_state_file_is_not_an_error(self):
        self.assertEqual(self.collector.published_state(), {})


if __name__ == "__main__":
    unittest.main()
