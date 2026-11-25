"""CART IW1 status decoder and capture report. No serial or vehicle I/O."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))

from ford_dcl.cart_status import (  # noqa: E402
    LHBH1_FLAG_INIT,
    decode_status_block,
    extract_commands,
    parity_ok,
    summarize_cart_status,
)
import cart_status_report as report  # noqa: E402

VECTORS = json.loads((ROOT / "tests/fixtures/cart_status_vectors.json").read_text(encoding="utf-8"))


def _word(first: int, nibble: int) -> tuple[int, int]:
    parity = ((first >> 4) ^ (first & 15) ^ nibble ^ 0xA) & 15
    return first, (parity << 4) | nibble


def _header(frame_id: int) -> tuple[int, int]:
    return _word(0, frame_id)


def synthetic_transcript() -> str:
    lines = ["EVENT read_armed variant=STORED_0E"]
    lines.append("TX_PAD slot=0 expected=01B0 observed=01B0 tx_us=250000 done_us=252000 match=1")
    lines.append("TX_PAD slot=1 expected=FF5F observed=FF5F tx_us=252000 done_us=254000 match=1")
    lines.append("TX_PAD slot=2 expected=260E observed=260E tx_us=254000 done_us=256000 match=1")
    lines.append("TX_PAD slot=3 expected=00A0 observed=00A0 tx_us=256000 done_us=258000 match=1")
    stamp = 100_000
    status = {
        4: (0x26, 0),
        5: (0xFF, 0),
        6: (0x1F, 0),
        7: (0xFC, 0),
        8: (0x00, 0),
        9: (0x00, 0),
        10: (0xAD, 0),
        11: (0x38, 0),
    }
    for block in range(2):
        for frame in range(16):
            ident = _header(frame)[1]
            lines += [
                f"RX t_us={stamp} byte=00",
                f"RX t_us={stamp + 1000} byte=00",
                f"RX t_us={stamp + 2000} byte=00",
                f"RX t_us={stamp + 3000} byte={ident:02X}",
            ]
            if block == 1 and frame in status:
                first, second = _word(*status[frame])
                lines += [f"RX t_us={stamp + 4000} byte={first:02X}", f"RX t_us={stamp + 5000} byte={second:02X}"]
            stamp += 10_000
    lines.append("END reason=16")
    return "\n".join(lines) + "\n"


class CartStatusTests(unittest.TestCase):
    def test_shared_vectors_match_lhbh1_assembly(self):
        self.assertEqual(LHBH1_FLAG_INIT, VECTORS["flagInit"])
        self.assertEqual(LHBH1_FLAG_INIT, 0xBC1F)
        for vector in VECTORS["blocks"]:
            decoded = decode_status_block(vector["frames"])
            expected = vector["expect"]
            for key, value in expected.items():
                if key == "currentHex":
                    self.assertEqual(decoded["fields"]["currentMode"]["hex"], value, vector["name"])
                elif key in {"data12", "upperNibble"}:
                    self.assertEqual(decoded["fields"]["currentMode"][key], value, vector["name"])
                elif key == "flagsMatchInit":
                    self.assertEqual(decoded["dclFlags"] == LHBH1_FLAG_INIT, value, vector["name"])
                else:
                    self.assertEqual(decoded[key], value, f"{vector['name']} {key}")
        bad = next(item for item in VECTORS["blocks"] if item["name"] == "bad-parity-discarded")
        word = next(word for word in bad["frames"][0]["words"] if word["slot"] == 1)
        self.assertFalse(parity_ok(word["firstByte"], word["secondByte"]))

    def test_transition_acceptance_and_weak_zero_mode(self):
        idle = {"frameId": 4, "t_us": 1000, "periodUs": 10000, "words": [
            {"slot": 0, "firstByte": 0, "secondByte": 0xE4},
            {"slot": 1, "firstByte": 0x00, "secondByte": 0xA0},
        ]}
        entered = {"frameId": 4, "t_us": 200000, "periodUs": 42500, "words": [
            {"slot": 0, "firstByte": 0, "secondByte": 0xE4},
            {"slot": 1, "firstByte": 0x26, "secondByte": 0xE0},
        ]}
        changed = summarize_cart_status([idle, entered], [{"word": "260E", "t_us": 150000, "source": "TX_PAD"}])
        self.assertEqual(changed["collapsedModes"], [0x00, 0x26])
        self.assertTrue(changed["commands"][0]["accepted"])
        self.assertFalse(changed["commands"][0]["weak"])
        stayed = summarize_cart_status(
            [idle, {**idle, "t_us": 200000}],
            [{"word": "004E", "t_us": 150000, "source": "TX_PAD"}],
        )
        self.assertTrue(stayed["commands"][0]["accepted"])
        self.assertTrue(stayed["commands"][0]["weak"])

    def test_tx_pad_beats_metadata_and_bad_dps_is_marked_discarded(self):
        text = "\n".join([
            "EVENT read_armed variant=PIDMAP",
            "TX_PAD slot=0 expected=01B0 observed=01B0 tx_us=10 done_us=20 match=1",
            "TX_PAD slot=1 expected=FF5F observed=FF5F tx_us=30 done_us=40 match=1",
            "TX_PAD slot=2 expected=260E observed=260E tx_us=50 done_us=60 match=1",
            "TX_PAD slot=3 expected=00A0 observed=00A0 tx_us=70 done_us=80 match=1",
        ])
        commands = extract_commands(text, {"variant": "PIDMAP"})
        self.assertEqual(commands[0]["word"], "260E")
        self.assertEqual(commands[0]["source"], "TX_PAD")
        self.assertEqual(extract_commands("EVENT read_armed variant=PIDMAP_ALT", {"variant": "PIDMAP"})[0]["word"], "005E")
        echoed = decode_status_block([
            {"frameId": 0, "words": [{"slot": 0, "firstByte": 0, "secondByte": 0xA0}, {"slot": 1, "firstByte": 0x01, "secondByte": 0xB0}]},
            {"frameId": 1, "words": [{"slot": 0, "firstByte": 0, "secondByte": 0xB1}, {"slot": 1, "firstByte": 0xFF, "secondByte": 0x5F}]},
            {"frameId": 2, "words": [{"slot": 0, "firstByte": 0, "secondByte": 0xC2}, {"slot": 1, "firstByte": 0x26, "secondByte": 0xE1}]},
            {"frameId": 3, "words": [{"slot": 0, "firstByte": 0, "secondByte": 0xD3}, {"slot": 1, "firstByte": 0x00, "secondByte": 0xA0}]},
        ])
        self.assertEqual(echoed["dps"]["commandWord"], "26E1")
        self.assertTrue(echoed["dps"]["discarded"])

    def test_bus_echo_time_precedes_a_late_pad_stamp(self):
        def frame(frame_id, first, second, stamp):
            return {"frameId": frame_id, "t_us": stamp, "words": [
                {"slot": 0, "firstByte": 0, "secondByte": 0xA0},
                {"slot": 1, "firstByte": first, "secondByte": second},
            ]}
        frames = [
            frame(0, 0x01, 0xB0, 1000),
            frame(1, 0xFF, 0x5F, 2000),
            frame(2, 0x25, 0x3E, 3000),
            frame(3, 0x00, 0xA0, 4000),
            frame(4, 0x25, 0xD0, 5000),
        ]
        text = "TX_PAD slot=2 expected=253E observed=253E tx_us=9000 done_us=9100 match=1\n"
        preview = summarize_cart_status(frames)
        commands = report.merge_commands(text, {}, frames, preview["echoes"])
        summary = summarize_cart_status(frames, commands)
        self.assertEqual(commands[0]["t_us"], 3000)
        self.assertTrue(summary["commands"][0]["accepted"])
        self.assertFalse(summary["commands"][0]["weak"])

    def test_report_reads_a_zip_in_place(self):
        text = synthetic_transcript().encode("utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            archive = folder / "captures.zip"
            with zipfile.ZipFile(archive, "w") as bundle:
                bundle.writestr("captures/01-STORED_0E/raw.txt", text)
                bundle.writestr("captures/01-STORED_0E/metadata.json", b'{"variant":"STORED_0E"}\n')
            before = sorted(path.name for path in folder.iterdir())
            records = report.collect(archive)
            self.assertEqual(sorted(path.name for path in folder.iterdir()), before)
            self.assertFalse((folder / "raw.txt").exists())
            self.assertEqual(len(records), 1)
            record = records[0]
            self.assertEqual(record["sha256"], report.sha256(text))
            self.assertIn("26", record["modes"])
            command = next(item for item in record["commands"] if item["word"] == "260E")
            self.assertEqual(command["source"], "TX_PAD")
            self.assertTrue(command["accepted"])
            self.assertFalse(command["weak"])
            self.assertEqual(record["romLhbh1"], "38AD")
            self.assertEqual(record["romSwapped"], "AD38")
            self.assertGreater(record["selfTestComplete"], 0)
            self.assertEqual(record["align"], "ok")
            self.assertTrue(any("F4=26E0" in pattern["hex"] and "FA=ADD0" in pattern["hex"] and "FB=3810" in pattern["hex"] for pattern in record["patterns"]))


@unittest.skipUnless(os.environ.get("SME105_EVIDENCE_DIR"), "private archive not configured")
class PrivateEvidenceTests(unittest.TestCase):
    def test_discovery_zip_decodes_without_extracting(self):
        root = Path(os.environ["SME105_EVIDENCE_DIR"])
        archive = root / "phone-2026-11-08-readonly-audit/sme105-discovery-discovery-1794143950837-7g8zkg.zip"
        if not archive.is_file():
            self.skipTest("Nov 8 discovery zip is not in this evidence tree")
        parent_listing = sorted(path.name for path in archive.parent.iterdir())
        records = report.collect(archive)
        self.assertEqual(sorted(path.name for path in archive.parent.iterdir()), parent_listing)
        self.assertGreaterEqual(len(records), 1)
        self.assertTrue(any(record["sha256"] and record["files"] for record in records))
        self.assertTrue(any(record["parityValidStatusWords"] > 0 or record["align"] != "ok" for record in records))
