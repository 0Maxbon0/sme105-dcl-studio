import json
import unittest
from pathlib import Path

from ford_dcl.dmr_decoder import (
    decode_ad_pairs,
    decode_dmr_blocks,
    decode_pid_map_blocks,
    decode_pid_scan_blocks,
)

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "dmr_decoder_vectors.json").read_text())


def _vword(data: int, nibble: int = 0) -> dict[str, int]:
    b0 = data & 0xFF
    nib = nibble & 0x0F
    par = ((b0 >> 4) ^ (b0 & 0x0F) ^ nib ^ 0x0A) & 0x0F
    return {"firstByte": b0, "secondByte": (par << 4) | nib}


def _timed_block(mode: int, fid_words) -> dict:
    frames = []
    for fid in range(16):
        t0 = 1_000_000 + fid * 22_500
        words = [{"slot": 0, "t_us": t0 + 2500, **_vword(0x00, fid)}]
        if fid < 12:
            words.append({"slot": 1, "t_us": t0 + 5000, **_vword(mode if fid == 4 else 0x00, 0)})
        seq_slot = 2 if fid < 12 else 1
        for col, word in enumerate(fid_words(fid)):
            words.append({"slot": seq_slot, "t_us": t0 + (3 + col) * 2500, **word})
            seq_slot += 1
        frames.append({"frameId": fid, "t_us": t0, "words": words})
    return {"frames": frames}


class DmrDecoderTests(unittest.TestCase):
    def test_dmr_shared_vector_resolves_base_and_keeps_raw_evidence(self):
        decoded = decode_dmr_blocks(VECTORS["dmr"], VECTORS["dmr"]["profile"])
        self.assertEqual(decoded["blocks"][0]["currentMode"], 0x22)
        self.assertEqual(decoded["blocks"][0]["dmrBase"], 0x10)
        value = decoded["values"][0]
        self.assertEqual(value["address"], 0x10)
        self.assertEqual(value["firstByte"], 0x12)
        self.assertEqual(value["lastByte"], 0x34)
        self.assertEqual(value["min"], 0x12)
        self.assertEqual(value["max"], 0x34)
        self.assertTrue(value["changed"])
        self.assertEqual(value["uniqueValues"], [0x12, 0x34])
        self.assertEqual(value["evidenceStatus"], "Observed raw unscaled byte")
        self.assertEqual(value["baseEvidence"], "Base from profile DMR_REG")
        invalid = next(item for item in decoded["values"] if item["address"] == 0x11)
        self.assertEqual(invalid["badParityCount"], 1)

    def test_pidmap_shared_vector_preserves_layout_and_classification(self):
        decoded = decode_pid_map_blocks(VECTORS["pidmap"])
        self.assertEqual([item["pid"] for item in decoded["pids"]], [1, 0x40, 0xC8])
        self.assertEqual(decoded["pids"][0]["status"], "known_in_live")
        self.assertEqual(decoded["pids"][0]["slots"][0]["slot"], 4)
        self.assertEqual(decoded["pids"][1]["status"], "undiscovered_on_sme105")

    def test_dmr_decodes_all_60_offsets_with_silent_iw1_and_supports_ram2_ram3(self):
        for profile, base, start_off in (
            ("DMR_REG", 0x00, 0x10),
            ("DMR_RAM0", 0x80, 0x01),
            ("DMR_RAM1", 0x100, 0x01),
            ("DMR_RAM2", 0x140, 0x01),
            ("DMR_RAM3", 0x180, 0x01),
        ):
            block = _timed_block(
                0x22,
                lambda fid, s=start_off: [_vword(s + (fid - 1) * 4 + c) for c in range(4)] if fid >= 1 else [],
            )
            decoded = decode_dmr_blocks({"blocks": [block]}, profile)
            self.assertEqual(len(decoded["values"]), 60, profile)
            self.assertEqual([v["address"] for v in decoded["values"]], [base + start_off + i for i in range(60)])
            self.assertEqual([v["lastByte"] for v in decoded["values"]], [start_off + i for i in range(60)])

    def test_decode_ad_pairs_computes_10bit_8061_preview(self):
        ad = decode_ad_pairs([
            {"address": 0x0106, "lastByte": 0x80, "changed": False},
            {"address": 0x0107, "lastByte": 0x6D, "changed": True},
            {"address": 0x0108, "lastByte": 0xC0, "changed": False},
            {"address": 0x0109, "lastByte": 0x21, "changed": False},
            {"address": 0x0110, "lastByte": 0x00, "changed": True},
            {"address": 0x0111, "lastByte": 0x52, "changed": True},
            {"address": 0x0118, "lastByte": 0xC0, "changed": True},
            {"address": 0x0119, "lastByte": 0x2C, "changed": True},
        ])
        self.assertIn("Candidate 10-bit 8061 A/D interpretation — unverified", ad["evidenceStatus"])
        self.assertEqual(len(ad["pairs"]), 4)
        self.assertEqual(ad["pairs"][0]["count10"], 438)
        self.assertAlmostEqual(ad["pairs"][0]["volts"], 438 * 5.0 / 1024.0)
        self.assertTrue(ad["pairs"][0]["changed"])
        self.assertEqual(ad["pairs"][0]["correlationLabel"], "Unverified candidate")
        self.assertEqual(ad["pairs"][1]["count10"], 135)
        self.assertIn("IOCC (PID 0x2E)", ad["pairs"][1]["correlationLabel"])
        self.assertEqual(ad["pairs"][2]["count10"], 328)
        self.assertIn("IEGR (PID 0x07)", ad["pairs"][2]["correlationLabel"])
        self.assertIn("ITP (PID 0x09)", ad["pairs"][3]["correlationLabel"])

    def test_decode_pid_scan_blocks_highlights_new_nonzero_pids(self):
        load = _timed_block(0x41, lambda _fid: [])
        b1 = _timed_block(0x21, lambda fid: [
            _vword(0xFA, 0) if (1 + (fid - 1) * 4 + c) == 0x01 else
            _vword(0x55, 3) if (1 + (fid - 1) * 4 + c) == 0x3C else _vword(0, 0)
            for c in range(4)
        ] if fid >= 1 else [])
        res = decode_pid_scan_blocks({"blocks": [load, b1]}, "PID_SCAN_1")
        self.assertEqual(len(res["pids"]), 60)
        self.assertEqual([p["pid"] for p in res["newNonZeroPids"]], [0x3C])
        self.assertEqual(res["pids"][0]["knownName"], "N")
        self.assertTrue(res["pids"][0]["inLive"])

        b5 = _timed_block(0x21, lambda fid: [_vword(0x2A if (fid == 4 and c == 2) else 0, 0) for c in range(4)] if 1 <= fid <= 4 else [])
        res5 = decode_pid_scan_blocks({"blocks": [load, b5]}, "PID_SCAN_5")
        self.assertEqual(len(res5["pids"]), 15)
        self.assertEqual(res5["pids"][0]["pid"], 0xF1)
        self.assertEqual(res5["pids"][-1]["pid"], 0xFF)
        self.assertTrue(res5["pids"][-1]["nonZero"])

        bnew = _timed_block(0x21, lambda fid: [_vword(0x77 if (fid == 13 and c == 3) else 0x11 if (fid == 1 and c == 0) else 0, 0) for c in range(4)] if 1 <= fid <= 13 else [])
        resnew = decode_pid_scan_blocks({"blocks": [load, bnew]}, "PID_SCAN_NEW")
        self.assertEqual(len(resnew["pids"]), 52)
        self.assertEqual(resnew["pids"][0]["pid"], 0x1C)
        self.assertEqual(resnew["pids"][0]["firstRaw"], 0x11)
        self.assertEqual(resnew["pids"][-1]["pid"], 0xF8)
        self.assertEqual(resnew["pids"][-1]["firstRaw"], 0x77)


if __name__ == "__main__":
    unittest.main()
