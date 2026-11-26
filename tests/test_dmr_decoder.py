import json
import unittest
from pathlib import Path

from ford_dcl.dmr_decoder import decode_dmr_blocks, decode_pid_map_blocks

VECTORS = json.loads((Path(__file__).parent / "fixtures" / "dmr_decoder_vectors.json").read_text())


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


if __name__ == "__main__":
    unittest.main()
