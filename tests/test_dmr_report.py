"""Profile classification regressions for the read-only DMR evidence report."""
from pathlib import Path
import unittest

from scripts.dmr_report import detect_profile


class DmrReportProfileTests(unittest.TestCase):
    def test_repeated_status_mem_off0_feature_does_not_override_all_capture(self):
        text = "STATUS SME105_USB_BRIDGE_V1 mem_off0=1 fw=29\nEVENT read_armed variant=ALL valid_ms=15000\n"
        for name in ("2026-11-11_164857_9c2b7515", "2026-11-11_161858_08149c29"):
            with self.subTest(capture=name):
                self.assertEqual(detect_profile(text, Path(name) / "raw.txt", {}), "ALL")

    def test_status_feature_without_capture_marker_is_not_a_profile(self):
        self.assertIsNone(detect_profile("STATUS SME105_USB_BRIDGE_V1 mem_off0=1 fw=29\n", Path("raw.txt"), {}))
