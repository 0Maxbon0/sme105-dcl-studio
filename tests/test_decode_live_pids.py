from __future__ import annotations

import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import decode_live_pids as dl  # noqa: E402


def word(data: int) -> tuple[int, int]:
    b0, nib = data & 0xFF, (data >> 8) & 15
    par = (b0 & 15) ^ (b0 >> 4) ^ nib ^ 0xA
    return b0, (par << 4) | nib


def synthetic_capture(values: dict[int, int], pids=None, marker: str = "") -> str:
    lines = ["EVENT session=READ_CANDIDATE", marker] if marker else ["EVENT session=READ_CANDIDATE"]
    chosen = pids or dl.LIVE_PIDS
    t = 1_000_000
    for _block in range(3):
        for frame in range(16):
            slots = {1: word((frame << 8) | 0xF8)}  # ID word: rpm byte, frame id in bits 8-11
            if frame == 4:
                slots[2] = word(0x621)  # current DIAGMODE 21H, length 6
            pid = chosen[frame]
            if pid:
                slots[3] = word(values[pid])
            lines += [f"RX t_us={t} byte=00", f"RX t_us={t + 1042} byte=00"]
            for slot, (b0, b1) in slots.items():
                start = t + slot * 2500 - 2
                lines += [f"RX t_us={start} byte={b0:02X}", f"RX t_us={start + 1042} byte={b1:02X}"]
            t += 22_500
    lines.append("END reason=16")
    return "\n".join(lines) + "\n"


class DecodeLivePidsTests(unittest.TestCase):
    def test_scaling_and_slot_mapping(self) -> None:
        raw = {pid: 0 for pid in dl.LIVE_PIDS[1:]}
        raw.update({0x01: 200, 0x05: 1020, 0x0F: 0xEC, 0x10: 95, 0x11: 200, 0x03: 236})
        with tempfile.TemporaryDirectory() as tmp:
            cap = Path(tmp) / "live.txt"
            cap.write_text(synthetic_capture(raw), encoding="utf-8")
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(dl.decode(cap, Path(tmp) / "live.csv"), 0)
            rows = (Path(tmp) / "live.csv").read_text(encoding="utf-8").splitlines()
        text = out.getvalue()
        self.assertIn("0 parity rejects", text)
        last = {r.split(",")[1]: r.split(",")[3] for r in rows[1:]}
        self.assertEqual(last["N"], "800")          # 200 * 4 rpm
        self.assertEqual(last["IACT"], "1020")      # raw A/D counts
        self.assertEqual(last["ACT"], "-40.0")      # -20 * 2 degF = -40 degC
        self.assertEqual(last["ECT"], "87.8")       # 190 degF
        self.assertEqual(last["VBAT"], "12.5")      # 200 / 16 V
        self.assertEqual(last["BP"], "29.5")        # 236 / 8 inHg

    def test_live3_uses_the_live3_pid_list(self) -> None:
        raw = {pid: 80 for pid in dl.LIVE3_PIDS[1:]}
        raw[0x02] = 240
        with tempfile.TemporaryDirectory() as tmp:
            cap = Path(tmp) / "live3.txt"
            cap.write_text(
                synthetic_capture(raw, dl.LIVE3_PIDS, "EVENT read_armed variant=LIVE3"),
                encoding="utf-8",
            )
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(dl.decode(cap, Path(tmp) / "live3.csv"), 0)
            rows = (Path(tmp) / "live3.csv").read_text(encoding="utf-8").splitlines()
        names = {row.split(",")[1] for row in rows[1:]}
        self.assertIn("MAP", names)
        self.assertNotIn("VS", names)
        self.assertNotIn("FMEM_FLAGS", names)
        self.assertIn("MAP", out.getvalue())
        selected, all_mode = dl.select_pid_set("variant=LIVE3\n")
        self.assertIs(selected, dl.LIVE3_PIDS)
        self.assertFalse(all_mode)
        live2, _ = dl.select_pid_set("variant=LIVE2\n")
        self.assertIs(live2, dl.LIVE2_PIDS)
        live, _ = dl.select_pid_set("variant=LIVE\n")
        self.assertIs(live, dl.LIVE_PIDS)

    def test_no_values_without_mode_21h(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            cap = Path(tmp) / "none.txt"
            cap.write_text("EVENT session=READ_CANDIDATE\nRX t_us=1 byte=00\nEND reason=16\n",
                           encoding="utf-8")
            with redirect_stdout(io.StringIO()):
                self.assertEqual(dl.decode(cap, None), 1)

    def test_modern_rxb_seq_start_and_all_mode_decode(self) -> None:
        lines = [
            "EVENT read_armed variant=ALL valid_ms=15000 no_tx_yet=1",
            "EVENT session=READ_CANDIDATE epoch=1 boot_id=6C1B2819 session_id=8C0B13F8",
        ]
        t = 1_000_000
        seq = 1
        for mode in (0x41, 0x21):
            for frame in range(16):
                slots = {1: word((frame << 8) | 0xF8)}
                if frame == 4:
                    slots[2] = word(0x600 | mode)
                if mode == 0x21 and frame > 0:
                    for col, pid in enumerate(dl.ALL_LIVE_MAP[frame]):
                        if pid:
                            slots[3 + col] = word(200 if pid == 0x01 else 80)
                batch_bytes = [0, 0]
                batch_dt = [0, 1040]
                for slot in sorted(slots):
                    b0, b1 = slots[slot]
                    off = slot * 2500
                    batch_bytes.extend((b0, b1))
                    batch_dt.extend((off, off + 1040))
                hex_data = "".join(f"{b:02X}" for b in batch_bytes)
                dt_str = ",".join(str(d) for d in batch_dt)
                lines.append(f"RXB t_us={t} seq_start={seq} data={hex_data} dt={dt_str}")
                seq += len(batch_bytes)
                t += 22_500
        lines.append("END reason=16")
        with tempfile.TemporaryDirectory() as tmp:
            cap = Path(tmp) / "all_seq.txt"
            cap.write_text("\n".join(lines) + "\n", encoding="utf-8")
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(dl.decode(cap, None), 0)
        self.assertIn("0 parity rejects", out.getvalue())
        self.assertIn("N        rpm       1       800", out.getvalue())

    def test_bitmap1_matches_app_bit_positions(self) -> None:
        raw = {pid: 0 for pid in dl.LIVE2_PIDS[1:]}
        raw[0x1A] = 0x880  # BITMAP_0 bits 7 + 11
        raw[0x1B] = (1 << 3) | (1 << 4) | (1 << 7)  # BITMAP_1 bits 3, 4, 7
        raw[0x24] = 0x0A  # FMEM_FLAGS bits 1 + 3
        with tempfile.TemporaryDirectory() as tmp:
            cap = Path(tmp) / "live2.txt"
            cap.write_text(
                synthetic_capture(raw, dl.LIVE2_PIDS, "EVENT read_armed variant=LIVE2"),
                encoding="utf-8",
            )
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(dl.decode(cap, None), 0)
        summary = out.getvalue()
        self.assertIn("bit3  A/C selected                   set in 3/3", summary)
        self.assertIn("bit4  IDM input high                 set in 3/3", summary)
        self.assertIn("bit7  AM2 on                         set in 3/3", summary)
        self.assertIn("bit7  fuel pump on                   set in 3/3", summary)
        self.assertIn("bit11 A/C clutch disengaged          set in 3/3", summary)


if __name__ == "__main__":
    unittest.main()
