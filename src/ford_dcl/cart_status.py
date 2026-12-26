"""Pure CART IW1 status decode. No transport, serial, or vehicle I/O.

LHBH1 chapter 13 writes status in IW1 of frames 4..B after a DIAGMODE in
00H..7FH: frame 4 current mode, 5 next mode, 6/7 DCL flag low/high, 8/9 DMR
base low/high, A/B ROM calibration ID low/high. Bit 14 is self-test complete.
The flag register initializes to BC1FH.

Frame-inspector frames store the ID word as slot 0 and IW1 as slot 1. Timed
cart slots store the ID word as slot 1 and IW1 as slot 2. Both are accepted.

Low/high frame order is the LHBH1 order and is not independently proven for
every SME-105 field. Both 16-bit assemblies are returned when they differ.
A parity failure discards that word.
"""

from __future__ import annotations

import re
from typing import Any, Mapping, Sequence

LHBH1_FLAG_INIT = 0xBC1F
STATUS_IDS = {
    4: "currentMode",
    5: "nextMode",
    6: "dclFlagsLow",
    7: "dclFlagsHigh",
    8: "dmrBaseLow",
    9: "dmrBaseHigh",
    0xA: "romIdLow",
    0xB: "romIdHigh",
}
PERIOD_NOMINALS_MS = (10.0, 15.0, 17.5, 22.5, 42.5)

# Variant labels seen in EVENT lines and export metadata. The command word's
# first byte is the DIAGMODE. TX_PAD / RX echo override this table.
VARIANT_WORDS = {
    "ECU_STATUS": "0381",
    "A": "0381",
    "STORED_0E": "260E",
    "0E": "260E",
    "STORED_A4": "26A4",
    "A4": "26A4",
    "KOEO": "253E",
    "KOER": "253E",
    "KOEO_ALT": "2594",
    "PIDMAP_TX": "4196",
    "LIVE": "21F6",
    "LIVE2": "21F6",
    "LIVE3": "21F6",
    "ALL": "21F6",
    "DASH": "21F6",
    "SMART": "21F6",
    "PID_VALUES": "21F6",
    "PIDMAP": "005E",
    "PIDMAP_ALT": "004E",
    "DMRMAP_TX": "42A6",
    "DMRMAP": "242E",
    "DMR": "22C6",
    "DMR_VALUES": "22C6",
    "BOTH": "271E",
    "PID_DMR_BOTH": "271E",
    "MEM": "42F3",
    "MEM_SINGLE": "42F3",
    "MEM_OFF0": "42F3",
    "MEM_PARITY": "42F3",
    "OFF": "80CE",
    "GO_OFFLINE": "80CE",
    "CLEAR_A1": "01A1",
    "CLEAR_F4": "01F4",
    "CLR": "0291",
    "CLEAR_DTC": "0291",
    "CHANGE_BAUD": "8174",
    "STOP_PID_FLOW": "411E",
}

_TX_PAD = re.compile(
    r"^TX_PAD\b.*\bslot=(\d+)\b.*\bexpected=([0-9A-Fa-f]{4})\b.*\btx_us=(\d+)",
    re.IGNORECASE,
)
_VARIANT = re.compile(r"^EVENT\b.*\bvariant=([A-Za-z0-9_]+)", re.IGNORECASE)


def parity_ok(first: int, second: int) -> bool:
    return ((first & 15) ^ (first >> 4) ^ (second & 15) ^ 0x0A) == (second >> 4)


def data12(first: int, second: int) -> int:
    return ((second & 0x0F) << 8) | (first & 0xFF)


def encode_status_byte(byte: int, data_nibble: int = 0) -> tuple[int, int]:
    value = byte & 0xFF
    nibble = data_nibble & 0x0F
    parity = ((value >> 4) ^ (value & 0x0F) ^ nibble ^ 0x0A) & 0x0F
    return value, ((parity << 4) | nibble) & 0xFF


def _frame_id(frame: Mapping[str, Any]) -> int | None:
    raw = frame.get("frameId", frame.get("id", frame.get("fid")))
    if isinstance(raw, bool) or not isinstance(raw, int):
        return None
    return raw


def _word_bytes(word: Mapping[str, Any] | None) -> tuple[int, int] | None:
    if not isinstance(word, Mapping):
        return None
    first = word.get("firstByte", word.get("first"))
    second = word.get("secondByte", word.get("second"))
    raw = word.get("rawBytes")
    if first is None and isinstance(raw, (list, tuple)) and raw:
        first = raw[0]
    if second is None and isinstance(raw, (list, tuple)) and len(raw) > 1:
        second = raw[1]
    if isinstance(first, bool) or isinstance(second, bool):
        return None
    if not isinstance(first, int) or not isinstance(second, int):
        return None
    return first & 0xFF, second & 0xFF


def iw1_word(frame: Mapping[str, Any]) -> Mapping[str, Any] | None:
    """IW1. Slot 0 present means frame-inspector numbering."""
    words = frame.get("words")
    if isinstance(words, list) and words:
        by_slot: dict[int, Mapping[str, Any]] = {}
        for word in words:
            if isinstance(word, Mapping) and word.get("slot") is not None:
                by_slot[int(word["slot"])] = word
        if 0 in by_slot:
            return by_slot.get(1)
        slot1 = by_slot.get(1)
        slot2 = by_slot.get(2)
        frame_id = _frame_id(frame)
        slot1_bytes = _word_bytes(slot1)
        if (
            slot2 is not None
            and slot1_bytes is not None
            and frame_id is not None
            and (slot1_bytes[1] & 0x0F) == (frame_id & 0x0F)
            and parity_ok(*slot1_bytes)
        ):
            return slot2
        for word in words:
            if isinstance(word, Mapping) and word.get("slotName") == "IW1":
                return word
        return slot1
    slots = frame.get("slots")
    if isinstance(slots, Mapping):
        timed = slots.get(2, slots.get("2"))
        if isinstance(timed, (list, tuple)) and len(timed) >= 2:
            return {
                "slot": 2,
                "slotName": "IW1",
                "firstByte": timed[0],
                "secondByte": timed[1],
                "t_us": frame.get("t_us"),
            }
    return None


def _read_iw1(frame: Mapping[str, Any] | None) -> dict[str, Any]:
    if frame is None:
        return {"present": False, "parityValid": False, "byte": None, "t_us": None}
    word = iw1_word(frame)
    raw = _word_bytes(word)
    if raw is None:
        return {"present": False, "parityValid": False, "byte": None, "t_us": frame.get("t_us")}
    first, second = raw
    valid = parity_ok(first, second)
    return {
        "present": True,
        "parityValid": valid,
        "firstByte": first,
        "secondByte": second,
        "data12": data12(first, second),
        "upperNibble": second & 0x0F,
        "hex": f"{first:02X}{second:02X}",
        "byte": first if valid else None,
        "t_us": (word or {}).get("t_us", frame.get("t_us")),
    }


def _assemble(low: Mapping[str, Any], high: Mapping[str, Any]) -> dict[str, Any]:
    if not low.get("parityValid") or not high.get("parityValid"):
        return {"lhbh1": None, "swapped": None, "ambiguous": None}
    lhbh1 = ((int(high["firstByte"]) << 8) | int(low["firstByte"])) & 0xFFFF
    swapped = ((int(low["firstByte"]) << 8) | int(high["firstByte"])) & 0xFFFF
    return {"lhbh1": lhbh1, "swapped": swapped, "ambiguous": lhbh1 != swapped}


def decode_status_block(frames: Sequence[Mapping[str, Any]] | None) -> dict[str, Any]:
    """Decode IW1 status fields from the frames of one CART block."""
    by_id: dict[int, Mapping[str, Any]] = {}
    for frame in frames or ():
        frame_id = _frame_id(frame)
        if frame_id is None or not 0 <= frame_id <= 15 or frame_id in by_id:
            continue
        by_id[frame_id] = frame
    fields: dict[str, dict[str, Any]] = {}
    valid = invalid = missing = 0
    for frame_id, name in STATUS_IDS.items():
        read = _read_iw1(by_id.get(frame_id))
        fields[name] = read
        if not read["present"]:
            missing += 1
        elif read["parityValid"]:
            valid += 1
        else:
            invalid += 1
    flags = _assemble(fields["dclFlagsLow"], fields["dclFlagsHigh"])
    dmr = _assemble(fields["dmrBaseLow"], fields["dmrBaseHigh"])
    rom = _assemble(fields["romIdLow"], fields["romIdHigh"])
    dps = [_read_iw1(by_id.get(index)) for index in range(4)]
    echo = dps[2]
    envelope = dps[0].get("hex") == "01B0" and dps[1].get("hex") == "FF5F" and echo.get("present")
    idle_or_bad = any(
        (not word.get("present") or not word.get("parityValid") or (index != 1 and word.get("data12") == 0xFFF))
        for index, word in enumerate(dps)
    )
    return {
        "currentMode": fields["currentMode"]["byte"],
        "nextMode": fields["nextMode"]["byte"],
        "currentModeTime": fields["currentMode"]["t_us"],
        "nextModeTime": fields["nextMode"]["t_us"],
        "dclFlags": flags["lhbh1"],
        "dclFlagsSwapped": flags["swapped"],
        "flagsAmbiguous": flags["ambiguous"],
        "selfTestComplete": None if flags["lhbh1"] is None else bool((flags["lhbh1"] >> 14) & 1),
        "selfTestCompleteSwapped": None if flags["swapped"] is None else bool((flags["swapped"] >> 14) & 1),
        "dmrBase": dmr["lhbh1"],
        "dmrBaseSwapped": dmr["swapped"],
        "dmrAmbiguous": dmr["ambiguous"],
        "romId": rom["lhbh1"],
        "romIdSwapped": rom["swapped"],
        "romAmbiguous": rom["ambiguous"],
        "upperNibbleNonZero": any(
            field.get("present") and field.get("parityValid") and field.get("upperNibble") not in (0, None)
            for field in fields.values()
        ),
        "fields": fields,
        "parityValidStatusWords": valid,
        "parityInvalidStatusWords": invalid,
        "missingStatusWords": missing,
        "dps": {
            "words": [word.get("hex") for word in dps],
            "commandWord": echo.get("hex") if envelope else None,
            "commandMode": echo.get("byte") if envelope and echo.get("parityValid") else None,
            "lengthNibble": echo.get("upperNibble") if envelope and echo.get("parityValid") else None,
            "parityValid": bool(envelope and all(word.get("parityValid") for word in dps)),
            "discarded": bool(envelope and idle_or_bad),
            "t_us": echo.get("t_us"),
        },
    }


def group_status_blocks(frames: Sequence[Mapping[str, Any]] | None) -> list[dict[str, Any]]:
    """Split reconstructed frames into CART blocks. Does not mutate frames."""
    blocks: list[dict[str, Any]] = []
    current: dict[str, Any] | None = None

    def finish() -> None:
        nonlocal current
        if current and current["frames"]:
            blocks.append(current)
        current = None

    for frame in frames or ():
        frame_id = _frame_id(frame)
        if frame_id is None or not 0 <= frame_id <= 15:
            continue
        prev = _frame_id(current["frames"][-1]) if current and current["frames"] else None
        if current is None or frame_id == 0 or (prev is not None and frame_id <= prev):
            finish()
            current = {"frames": [], "startUs": frame.get("t_us")}
        assert current is not None
        current["frames"].append(frame)
        if current["startUs"] is None and frame.get("t_us") is not None:
            current["startUs"] = frame.get("t_us")
        if frame_id == 15:
            finish()
    finish()
    return blocks


def _median(values: list[float]) -> float | None:
    if not values:
        return None
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def nominal_period_ms(period_us: float | None) -> float | None:
    if period_us is None:
        return None
    ms = period_us / 1000.0
    best = None
    best_delta = None
    for nominal in PERIOD_NOMINALS_MS:
        tolerance = 1.5 if nominal >= 40 else 1.0
        delta = abs(ms - nominal)
        if delta <= tolerance and (best_delta is None or delta < best_delta):
            best = nominal
            best_delta = delta
    return best


def _tally(values: list[Any]) -> list[dict[str, Any]]:
    counts: dict[Any, int] = {}
    for value in values:
        if value is None:
            continue
        counts[value] = counts.get(value, 0) + 1
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0] if isinstance(item[0], int) else str(item[0])))
    return [{"value": value, "count": count} for value, count in ranked]


def _majority(values: list[Any]) -> dict[str, Any]:
    ranked = _tally(values)
    return ranked[0] if ranked else {"value": None, "count": 0}


def _complete(frames: Sequence[Mapping[str, Any]]) -> bool:
    return len(frames) == 16 and all(_frame_id(frame) == index for index, frame in enumerate(frames))


def _block_time(block: Mapping[str, Any]) -> int | None:
    value = block.get("currentModeTime")
    if value is None:
        value = block.get("startUs")
    return value if isinstance(value, int) else None


def command_mode(word: str | None) -> int | None:
    hex_word = re.sub(r"[^0-9A-Fa-f]", "", word or "").upper()
    if len(hex_word) < 2:
        return None
    return int(hex_word[:2], 16)


def summarize_cart_status(
    frames: Sequence[Mapping[str, Any]] | None,
    commands: Sequence[Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Per-capture status summary. See the JS module for acceptance rules."""
    grouped = group_status_blocks(frames)
    blocks = []
    for index, group in enumerate(grouped):
        decoded = decode_status_block(group["frames"])
        periods = [
            float(frame["periodUs"])
            for frame in group["frames"]
            if isinstance(frame.get("periodUs"), (int, float)) and not isinstance(frame.get("periodUs"), bool) and frame["periodUs"] > 0
        ]
        median_us = _median(periods)
        blocks.append({
            "index": index,
            "startUs": group["startUs"],
            "frameCount": len(group["frames"]),
            "complete": _complete(group["frames"]),
            "medianPeriodUs": median_us,
            "nominalMs": nominal_period_ms(median_us),
            **decoded,
        })
    valid = sum(block["parityValidStatusWords"] for block in blocks)
    invalid = sum(block["parityInvalidStatusWords"] for block in blocks)
    collapsed: list[int] = []
    for block in blocks:
        if block["currentMode"] is None:
            continue
        if not collapsed or collapsed[-1] != block["currentMode"]:
            collapsed.append(block["currentMode"])
    rom_pairs = [block for block in blocks if block["romId"] is not None]
    dmr_pairs = [block for block in blocks if block["dmrBase"] is not None]
    flag_pairs = [block for block in blocks if block["dclFlags"] is not None]
    rom_majority = _majority([block["romId"] for block in rom_pairs])
    rom_swapped = _majority([block["romIdSwapped"] for block in rom_pairs])
    evaluated = []
    for command in commands or ():
        mode = command_mode(str(command.get("word") or ""))
        raw_t = command.get("t_us")
        stamp = raw_t if isinstance(raw_t, int) else None
        after = [block for block in blocks if stamp is None or (_block_time(block) is not None and _block_time(block) >= stamp)]
        before = [] if stamp is None else [block for block in blocks if _block_time(block) is not None and _block_time(block) < stamp]
        matched = [block for block in after if mode is not None and block["currentMode"] == mode]
        next_matched = [block for block in after if mode is not None and block["nextMode"] == mode]
        evaluated.append({
            "word": re.sub(r"[^0-9A-Fa-f]", "", str(command.get("word") or "")).upper(),
            "source": command.get("source"),
            "mode": mode,
            "t_us": stamp,
            "accepted": bool(matched),
            "nextModeMatched": bool(next_matched),
            "weak": bool(matched) and any(block["currentMode"] == mode for block in before),
            "matchCount": len(matched),
            "nextMatchCount": len(next_matched),
        })
    echoes = [
        {
            "blockIndex": block["index"],
            "t_us": block["dps"]["t_us"],
            "word": block["dps"]["commandWord"],
            "mode": block["dps"]["commandMode"],
            "parityValid": block["dps"]["parityValid"],
            "discarded": block["dps"]["discarded"],
            "words": block["dps"]["words"],
        }
        for block in blocks
        if block["dps"]["commandWord"]
    ]
    if not blocks:
        align = "no reconstructed CART blocks"
    elif valid == 0 and invalid == 0:
        align = "frames aligned but IW1 absent on status frames 4-B"
    elif valid == 0:
        align = "status IW1 present but every word failed vertical parity"
    else:
        align = "ok"
    latest = next((block for block in reversed(blocks) if block["parityValidStatusWords"] > 0), None)
    self_test_known = [block for block in blocks if block["selfTestComplete"] is not None]
    return {
        "decodable": valid > 0,
        "blockCount": len(blocks),
        "completeBlockCount": sum(1 for block in blocks if block["complete"]),
        "parityValidStatusWords": valid,
        "parityInvalidStatusWords": invalid,
        "collapsedModes": collapsed,
        "modeTransitions": [
            {
                "blockIndex": block["index"],
                "t_us": block["currentModeTime"],
                "currentMode": block["currentMode"],
                "nextMode": block["nextMode"],
            }
            for block in blocks
            if block["currentMode"] is not None
        ],
        "rom": {
            "lhbh1Majority": rom_majority["value"],
            "lhbh1Count": rom_majority["count"],
            "swappedMajority": rom_swapped["value"],
            "swappedCount": rom_swapped["count"],
            "parityValidPairs": len(rom_pairs),
            "candidates": _tally([block["romId"] for block in rom_pairs]),
            "swappedCandidates": _tally([block["romIdSwapped"] for block in rom_pairs]),
            "ambiguous": any(block["romAmbiguous"] for block in rom_pairs),
            "lowBytes": _tally([block["fields"]["romIdLow"]["byte"] for block in blocks]),
            "highBytes": _tally([block["fields"]["romIdHigh"]["byte"] for block in blocks]),
        },
        "dmr": {
            "lhbh1Majority": _majority([block["dmrBase"] for block in dmr_pairs])["value"],
            "candidates": _tally([block["dmrBase"] for block in dmr_pairs]),
            "swappedCandidates": _tally([block["dmrBaseSwapped"] for block in dmr_pairs]),
            "parityValidPairs": len(dmr_pairs),
            "ambiguous": any(block["dmrAmbiguous"] for block in dmr_pairs),
        },
        "flags": {
            "lhbh1Majority": _majority([block["dclFlags"] for block in flag_pairs])["value"],
            "candidates": _tally([block["dclFlags"] for block in flag_pairs]),
            "swappedCandidates": _tally([block["dclFlagsSwapped"] for block in flag_pairs]),
            "parityValidPairs": len(flag_pairs),
            "powerUpCount": sum(1 for block in flag_pairs if block["dclFlags"] == LHBH1_FLAG_INIT),
            "selfTestCompleteCount": sum(1 for block in self_test_known if block["selfTestComplete"]),
            "selfTestClearCount": sum(1 for block in self_test_known if block["selfTestComplete"] is False),
            "ambiguous": any(block["flagsAmbiguous"] for block in flag_pairs),
        },
        "periods": _tally([block["nominalMs"] for block in blocks if block["nominalMs"] is not None]),
        "commands": evaluated,
        "echoes": echoes,
        "align": align,
        "latest": latest,
        "blocks": blocks,
    }


def align_tx_time(raw: int, frames: Sequence[Mapping[str, Any]]) -> int:
    """Place a uint32 TX timestamp on the unwrapped frame timeline."""
    times = [int(frame["t_us"]) for frame in frames if isinstance(frame.get("t_us"), int)]
    value = raw & 0xFFFFFFFF
    if not times:
        return value
    anchors = (times[0], times[len(times) // 2], times[-1])
    best = None
    span = (min(times), max(times))
    for anchor in anchors:
        base = (anchor // 0x100000000) * 0x100000000 + value
        for candidate in (base - 0x100000000, base, base + 0x100000000):
            if candidate < span[0] - 5_000_000 or candidate > span[1] + 5_000_000:
                distance = min(abs(candidate - bound) for bound in span)
            else:
                distance = 0 if span[0] <= candidate <= span[1] else min(abs(candidate - bound) for bound in span)
            if best is None or distance < best[0]:
                best = (distance, candidate)
    return value if best is None else best[1]


def extract_commands(text: str, metadata: Mapping[str, Any] | None = None) -> list[dict[str, Any]]:
    """Command words from TX_PAD envelopes, with EVENT/metadata as labels."""
    variant_at: list[tuple[int, str]] = []
    pads: list[tuple[int, int, str, int]] = []
    for index, line in enumerate(text.splitlines()):
        variant = _VARIANT.search(line)
        if variant:
            variant_at.append((index, variant.group(1)))
        pad = _TX_PAD.search(line)
        if pad:
            pads.append((index, int(pad.group(1)), pad.group(2).upper(), int(pad.group(3))))
    groups: list[dict[int, tuple[str, int, int]]] = []
    current: dict[int, tuple[str, int, int]] = {}
    for line_index, slot, expected, tx_us in pads:
        if slot == 0 or slot in current:
            if current:
                groups.append(current)
            current = {}
        current[slot] = (expected, tx_us, line_index)
    if current:
        groups.append(current)
    commands = []
    for group in groups:
        if 2 not in group:
            continue
        word, tx_us, line_index = group[2]
        variant = next((name for index, name in reversed(variant_at) if index <= line_index), None)
        envelope = group.get(0, ("", 0, 0))[0] == "01B0" and group.get(1, ("", 0, 0))[0] == "FF5F"
        commands.append({
            "word": word,
            "t_us": tx_us,
            "source": "TX_PAD",
            "variant": variant,
            "envelope": envelope,
            "qualifier": group.get(3, (None, None, None))[0],
            "mode": command_mode(word),
        })
    if commands:
        return commands
    variant = None
    if isinstance(metadata, Mapping):
        variant = metadata.get("variant") or metadata.get("candidateId")
    if variant is None:
        variant = variant_at[-1][1] if variant_at else None
    word = VARIANT_WORDS.get(str(variant).upper()) if variant else None
    if not word:
        return []
    return [{
        "word": word,
        "t_us": None,
        "source": "metadata" if metadata and (metadata.get("variant") or metadata.get("candidateId")) else "EVENT",
        "variant": variant,
        "envelope": None,
        "qualifier": None,
        "mode": command_mode(word),
    }]
