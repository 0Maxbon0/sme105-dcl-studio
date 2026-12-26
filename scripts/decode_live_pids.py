"""Decode an SME105 bridge LIVE (DIAGMODE 41H/21H) capture into PID values.

Frame layout (LHBH1 ch.13): sync, ID word (IW0), IW1 (DPS/status), IW2..
The bridge loads one PID per frame into IW2 for LIVE/LIVE2/LIVE3, or
three slots (IW2..IW4) for ALL; mode 21H returns values in the same slots. Scaling follows LHBH1 13-29 "PID Code Tables".
"""

from __future__ import annotations

import argparse
import csv
import re
import sys
from dataclasses import dataclass
from pathlib import Path
try:
    from .rx_batch import parse_rx_batch
except ImportError:
    from rx_batch import parse_rx_batch

RX = re.compile(r"RX t_us=(\d+) byte=([0-9A-F]{2})")
# Must match kLivePids in firmware/sme105_usb_bridge/sme105_usb_bridge.ino.
LIVE_PIDS = (0x00, 0x01, 0x0F, 0x10, 0x05, 0x06, 0x09, 0x11,
             0x03, 0x04, 0x0C, 0x0D, 0x08, 0x18, 0x27, 0x28)
LIVE2_PIDS = (0x00, 0x01, 0x24, 0x25, 0x2B, 0x09, 0x2A, 0x15,
              0x1A, 0x1B, 0x2F, 0x2E, 0x0B, 0x0E, 0x2D, 0x11)
LIVE3_PIDS = (0x00, 0x01, 0x02, 0x07, 0x12, 0x13, 0x17, 0x26,
              0x30, 0x32, 0x35, 0x36, 0x37, 0x38, 0x11, 0x04)
ALL_LIVE_MAP = (
    (0,0,0), (0x01,0x15,0x1B), (0x18,0x04,0x24), (0x09,0x0D,0x10),
    (0x27,0x11,0x0F), (0x26,0x2A,0x06), (0x08,0x0E,0x05),
    (0x0C,0x1A,0x03), (0x01,0x15,0x28), (0x18,0x04,0x1B),
    (0x09,0x0D,0x24), (0x27,0x11,0x2B), (0x26,0x2A,0x2D),
    (0x08,0x0E,0x17), (0x0C,0x1A,0x25), (0x07,0x2E,0x0B),
)
# LHBH1 13-31/32 & community wiki bitmap definitions (bit index within 12-bit value; vehicle unverified).
BITMAP_BITS = {
    "BITMAP_0": {6: "not in neutral/park", 7: "fuel pump on",
                 10: "canister purge active", 11: "A/C clutch disengaged"},
    "BITMAP_1": {0: "closed loop fuel", 1: "power steering switch closed",
                 3: "A/C selected", 4: "IDM input high", 5: "AM1 on", 7: "AM2 on",
                 8: "overdrive cancel"},
}
SLOT_US = 2500


def s8(v: int) -> int:
    v &= 0xFF
    return v - 256 if v & 0x80 else v


def f_to_c(f: float) -> float:
    return (f - 32.0) / 1.8


# name, unit, scaler(raw 12-bit value) per LHBH1 13-29.
PIDS = {
    0x01: ("N", "rpm", lambda v: v * 4),
    0x03: ("BP", "inHg", lambda v: (v & 0xFF) / 8),
    0x04: ("SAFTOT", "deg", lambda v: s8(v) / 4),
    0x05: ("IACT", "A/D", lambda v: v),
    0x06: ("IECT", "A/D", lambda v: v),
    0x08: ("IEGO1", "A/D", lambda v: v),
    0x09: ("ITP", "A/D", lambda v: v),
    0x0C: ("FUELPW1", "ticks", lambda v: v * 32),
    0x0D: ("LAMBSE1", "lambda", lambda v: v / 2048),
    0x0F: ("ACT", "degC", lambda v: round(f_to_c(s8(v) * 2), 1)),
    0x10: ("ECT", "degC", lambda v: round(f_to_c(s8(v) * 2), 1)),
    0x11: ("VBAT", "V", lambda v: (v & 0xFF) / 16),
    0x18: ("VS", "mph", lambda v: v / 32),
    0x27: ("LOAD", "%", lambda v: round(v * 0.0488, 2)),
    0x28: ("KAMRF1", "A/F", lambda v: v / 16),
    0x24: ("FMEM_FLAGS", "bits", lambda v: v & 0xFF),
    0x25: ("FMEM_FLAG2", "bits", lambda v: v & 0xFF),
    0x2B: ("RATCH", "TPcnt", lambda v: v / 4),
    0x2A: ("DSDRPM", "rpm", lambda v: (v & 0xFF) * 16),
    0x15: ("ISCDTY", "%", lambda v: round(v * 100 / 2048, 1)),
    0x1A: ("BITMAP_0", "bits", lambda v: v),
    0x1B: ("BITMAP_1", "bits", lambda v: v),
    0x2F: ("INDS", "A/D", lambda v: v),
    0x02: ("MAP", "inHg", lambda v: (v & 0xFF) / 8),
    0x07: ("IEGR", "counts", lambda v: v),
    0x12: ("MAP_FREQ", "Hz", lambda v: v / 16),
    0x13: ("EGRDC", "%", lambda v: round(v * 100 / 2048, 1)),
    0x17: ("VSBAR", "mph", lambda v: (v & 0xFF) / 2),
    0x26: ("MAF", "counts", lambda v: v),  # identity unverified, retained raw
    0x30: ("BCSDC", "%", lambda v: round(v * 100 / 2048, 1)),
    0x32: ("GR_CM", "", lambda v: v & 0xFF),
    0x35: ("ETVOCM", "V", lambda v: v / 4),
    0x36: ("TV_PRES", "psi", lambda v: (v & 0xFF) / 2),
    0x37: ("ITOT", "counts", lambda v: v),
    0x38: ("PDL", "", lambda v: v & 0xFF),
    0x2E: ("IOCC", "A/D", lambda v: v),
    0x0B: ("IVCAL", "A/D", lambda v: v),
    0x0E: ("APT", "", lambda v: s8(v)),
    0x2D: ("ATMR1", "s", lambda v: v),
}


DASH_MAP = ((0, 0, 0),) + tuple(
    (0x01, 0x18, (0x27, 0x0E, 0x10, 0x11)[i % 4]) for i in range(15)
)
SMART_MAP = ((0, 0, 0), (1, 9, 16), (24, 39, 17), (1, 3, 4), (24, 5, 6), (1, 8, 12), (24, 9, 13), (1, 39, 15), (40, 36, 37), (24, 43, 42), (1, 21, 26), (24, 9, 27), (1, 39, 46), (24, 11, 14), (1, 45, 7), (24, 23, 38))
SMART_MARKER = re.compile(r"(?:variant=|live_pid_map set=)SMART(?:\s|$)")
DASH_MARKER = re.compile(r"(?:variant=|live_pid_map set=)DASH(?:\s|$)")


def select_pid_set(text: str) -> tuple[tuple[int, ...], bool]:
    """Return (pid list, all-mode). LIVE3 must be tested before LIVE2 and LIVE."""
    if SMART_MARKER.search(text):
        return tuple(dict.fromkeys(pid for frame in SMART_MAP for pid in frame)), True
    if DASH_MARKER.search(text):
        return tuple(dict.fromkeys(pid for frame in DASH_MAP for pid in frame)), True
    if re.search(r"(?:variant=|live_pid_map set=)ALL(?:\s|$)", text):
        return tuple(dict.fromkeys(pid for frame in ALL_LIVE_MAP for pid in frame)), True
    if re.search(r"(?:variant=|live_pid_map set=)LIVE3(?:\s|$)", text):
        return LIVE3_PIDS, False
    if re.search(r"(?:variant=|live_pid_map set=)LIVE2(?:\s|$)", text):
        return LIVE2_PIDS, False
    return LIVE_PIDS, False


def parity_ok(b0: int, b1: int) -> bool:
    return ((b0 & 15) ^ (b0 >> 4) ^ (b1 & 15) ^ 0xA) == (b1 >> 4)


@dataclass
class Frame:
    t: int
    fid: int
    slots: dict[int, tuple[int, int]]


def frames_from(rx: list[tuple[int, int]]) -> list[Frame]:
    words: list[list[tuple[int, int]]] = []
    last_wire = None
    clock = 0
    for wire_t, b in rx:
        if last_wire is None:
            clock = wire_t
        else:
            delta = (wire_t - last_wire) & 0xFFFFFFFF
            if delta > 0x7FFFFFFF:
                raise ValueError("RX timestamps reversed")
            clock += delta
        last_wire = wire_t
        t = clock
        if words and t - words[-1][-1][0] <= 1300 and len(words[-1]) < 2:
            words[-1].append((t, b))
        else:
            words.append([(t, b)])
    frames: list[Frame] = []
    for i, w in enumerate(words[:-1]):
        nxt = words[i + 1]
        # ID word low byte is the RPM/status byte (non-zero when running).
        if ([b for _, b in w] == [0, 0] and len(nxt) == 2
                and (not frames or w[0][0] - frames[-1].t >= 4000)
                and parity_ok(nxt[0][1], nxt[1][1])):
            frames.append(Frame(w[0][0], nxt[1][1] & 15, {}))
        elif frames and len(w) == 2:
            slot = round((w[0][0] - frames[-1].t) / SLOT_US)
            frames[-1].slots.setdefault(slot, (w[0][1], w[1][1]))
    return frames


def decode(path: Path, csv_path: Path | None) -> int:
    text = path.read_text(encoding="utf-8", errors="replace")
    start = text.find("EVENT session=READ_CANDIDATE")
    if start < 0:
        print("no READ session in capture", file=sys.stderr)
        return 2
    end = text.find("END reason=", start)
    rx = []
    try:
        for line in text[start:end if end > 0 else None].splitlines():
            if line.startswith("RXB "):
                rx.extend(parse_rx_batch(line.encode("ascii")))
            else:
                rx.extend((int(t), int(b, 16)) for t, b in RX.findall(line))
    except (ValueError, UnicodeError) as exc:
        print(f"invalid compact RX evidence: {exc}")
        return 2
    frames = frames_from(rx)
    pid_set, all_mode = select_pid_set(text)
    multi_map = SMART_MAP if SMART_MARKER.search(text) else DASH_MAP if DASH_MARKER.search(text) else ALL_LIVE_MAP
    rows: list[tuple[float, str, int, float]] = []
    bad = 0
    mode = None
    map_load_seen = False
    t0 = frames[0].t if frames else 0
    for fr in frames:
        if fr.fid == 4:
            if 2 not in fr.slots or not parity_ok(*fr.slots[2]):
                bad += int(2 in fr.slots)
                mode = None
                map_load_seen = False
                continue
            mode = fr.slots[2][0]
            if mode == 0x41:
                map_load_seen = True
        if mode != 0x21 or fr.fid == 0:
            continue
        if all_mode and not map_load_seen:
            continue
        assigned = multi_map[fr.fid] if all_mode else (pid_set[fr.fid],)
        for column, pid in enumerate(assigned):
            word = fr.slots.get(3 + column)
            if not pid or word is None:
                continue
            if not parity_ok(*word):
                bad += 1
                continue
            raw = ((word[1] & 15) << 8) | word[0]
            rows.append(((fr.t - t0 + column * SLOT_US) / 1e6, PIDS[pid][0], raw, PIDS[pid][2](raw)))
    if not rows:
        print("no 21H value slots decoded (ECU never entered mode 21H?)")
        return 1
    print(f"{len(rows)} values, {bad} parity rejects, "
          f"{rows[0][0]:.2f}s .. {rows[-1][0]:.2f}s")
    print(f"{'PID':8} {'unit':6} {'n':>4} {'first':>9} {'min':>9} {'max':>9} {'last':>9}  raw(last)")
    for pid in pid_set[1:]:
        name, unit, _ = PIDS[pid]
        vals = [r for r in rows if r[1] == name]
        if not vals:
            print(f"{name:8} {unit:6} {0:>4}")
            continue
        scaled = [v[3] for v in vals]
        print(f"{name:8} {unit:6} {len(vals):>4} {scaled[0]:>9} {min(scaled):>9} "
              f"{max(scaled):>9} {scaled[-1]:>9}  {vals[-1][2]}")
        if unit == "bits":
            seen = sorted({v[2] for v in vals})
            print(f"{'':16}distinct raw: {', '.join(f'0x{x:03X}' for x in seen)}")
            for bit, label in BITMAP_BITS.get(name, {}).items():
                on = sum(1 for v in vals if v[2] >> bit & 1)
                print(f"{'':16}bit{bit:<2} {label:<30} set in {on}/{len(vals)}")
    if csv_path:
        with csv_path.open("w", newline="", encoding="utf-8") as fh:
            writer = csv.writer(fh)
            writer.writerow(["t_s", "pid", "raw", "value"])
            writer.writerows(rows)
        print(f"CSV: {csv_path}")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("capture", type=Path, help="bridge USB transcript (.txt)")
    parser.add_argument("--csv", type=Path, help="write time series CSV")
    args = parser.parse_args(argv)
    return decode(args.capture, args.csv)


if __name__ == "__main__":
    raise SystemExit(main())
