"""Offline parity-checked DMR and PID-map decoding from reconstructed CART blocks."""
from __future__ import annotations

from collections import OrderedDict
from typing import Any, Mapping, Sequence

from .cart_status import decode_status_block, parity_ok

PROFILE_NAMES = frozenset({"MEM_PARITY", "MEM", "MEM_OFF0", "DMR", "DMR_REG", "DMR_RAM0", "DMR_RAM1", "DMRMAP", "BOTH"})
LIVE_PIDS = frozenset((0x01, 0x0F, 0x10, 0x05, 0x06, 0x09, 0x11, 0x03, 0x04, 0x0C, 0x0D, 0x08, 0x18, 0x27, 0x28,
                       0x24, 0x25, 0x2B, 0x2A, 0x15, 0x1A, 0x1B, 0x2F, 0x2E, 0x0B, 0x0E, 0x2D,
                       0x02, 0x07, 0x12, 0x13, 0x17, 0x26, 0x30, 0x32, 0x35, 0x36, 0x37, 0x38))
# Existing LHBH1 dictionary-only IDs retained by decode_live_pids but not loaded by the live profiles.
DICTIONARY_ONLY_PIDS = frozenset()

def _frame_id(frame: Mapping[str, Any]) -> int | None:
    raw = frame.get("frameId", frame.get("id", frame.get("fid")))
    return raw if isinstance(raw, int) and not isinstance(raw, bool) else None

def _indexed_words(frame: Mapping[str, Any]) -> dict[int, Mapping[str, Any]]:
    result = {int(w["slot"]): w for w in frame.get("words", ()) if isinstance(w, Mapping) and w.get("slot") is not None}
    if not result and isinstance(frame.get("slots"), Mapping):
        for key, pair in frame["slots"].items():
            if isinstance(pair, (list, tuple)) and len(pair) >= 2:
                result[int(key)] = {"slot": int(key), "firstByte": pair[0], "secondByte": pair[1]}
    return result

def _data_words(frame: Mapping[str, Any]) -> list[tuple[int, Mapping[str, Any]]]:
    words = _indexed_words(frame)
    start = 2 if 0 in words else 3  # inspector IW0 numbering vs timed CART slot numbering
    return [(slot, words[slot]) for slot in sorted(words) if slot >= start]

def _blocks(input_data: Any) -> Sequence[Mapping[str, Any]]:
    if isinstance(input_data, list):
        return input_data if all(isinstance(item, Mapping) and isinstance(item.get("frames"), list) for item in input_data) else ({"frames": input_data},)
    return input_data.get("blocks", ()) if isinstance(input_data, Mapping) else ()

def _offset(profile: str, frame: int, ordinal: int) -> int | None:
    if profile == "DMR_REG":
        return 0x10 + max(0, frame - 1) * 4 + ordinal
    if profile in {"DMR_RAM0", "DMR_RAM1"}:
        return 0x01 + max(0, frame - 1) * 4 + ordinal
    if profile in {"MEM", "MEM_PARITY", "MEM_OFF0"}:
        return frame
    return None

def _base(profile: str, status: Mapping[str, Any]) -> tuple[int | None, str]:
    fixed = {"DMR_REG": 0, "DMR_RAM0": 0x80, "DMR_RAM1": 0x100}
    if profile in fixed:
        return fixed[profile], f"Base from profile {profile}"
    if status.get("dmrBase") is not None:
        return int(status["dmrBase"]), "Base from IW1"
    return None, "Base unknown"

def decode_dmr_blocks(input_data: Any, profile_name: str | None = None) -> dict[str, Any]:
    """Decode raw bytes for modes 22/24/27 without sensor labels or scaling."""
    profile = str(profile_name or (input_data.get("profile", "") if isinstance(input_data, Mapping) else "")).upper()
    stats: OrderedDict[str, dict[str, Any]] = OrderedDict()
    block_results = []
    for block_index, block in enumerate(_blocks(input_data)):
        frames = block.get("frames", ())
        status = decode_status_block(frames)
        mode = status.get("currentMode")
        base, base_evidence = _base(profile, status)
        block_result = {"blockIndex": block_index, "currentMode": mode, "dmrBase": status.get("dmrBase"), "samples": 0, "badParityCount": 0}
        if mode not in (0x22, 0x24, 0x27):
            block_results.append(block_result)
            continue
        for frame in frames:
            fid = _frame_id(frame)
            if fid is None or not 0 <= fid <= 15:
                continue
            start_slot = 2 if 0 in _indexed_words(frame) else 3
            for slot, word in _data_words(frame):
                first = word.get("firstByte", word.get("first"))
                second = word.get("secondByte", word.get("second"))
                raw = word.get("rawBytes")
                if first is None and isinstance(raw, (list, tuple)) and raw:
                    first = raw[0]
                if second is None and isinstance(raw, (list, tuple)) and len(raw) > 1:
                    second = raw[1]
                if not isinstance(first, int) or not isinstance(second, int):
                    continue
                first, second = first & 0xFF, second & 0xFF
                valid = parity_ok(first, second)
                offset = _offset(profile, fid, slot - start_slot)
                resolved = base is not None and offset is not None
                address: int | str = base + offset if resolved else f"{fid}:{slot}"
                key = str(address)
                stat = stats.setdefault(key, {"address": address, "offset": offset, "frame": fid, "slot": slot,
                    "samples": 0, "firstByte": None, "lastByte": None, "min": None, "max": None,
                    "changed": False, "uniqueValues": [], "hex": None, "dec": None, "bin": None,
                    "badParityCount": 0, "evidenceStatus": "Observed raw unscaled byte", "baseEvidence": base_evidence})
                if not valid:
                    stat["badParityCount"] += 1
                    block_result["badParityCount"] += 1
                    continue
                if first not in stat["uniqueValues"]:
                    stat["uniqueValues"].append(first)
                    stat["uniqueValues"].sort()
                stat["samples"] += 1
                block_result["samples"] += 1
                if stat["firstByte"] is None:
                    stat["firstByte"] = first
                stat["lastByte"] = first
                stat["min"] = first if stat["min"] is None else min(stat["min"], first)
                stat["max"] = first if stat["max"] is None else max(stat["max"], first)
                stat["changed"] = len(stat["uniqueValues"]) > 1
                stat["hex"], stat["dec"], stat["bin"] = f"{first:02X}", first, f"{first:08b}"
        block_results.append(block_result)
    return {"profile": profile if profile in PROFILE_NAMES else (profile or None), "blocks": block_results,
            "values": list(stats.values()), "evidenceStatus": "Observed raw unscaled byte; no sensor names inferred"}

def decode_pid_map_blocks(input_data: Any) -> dict[str, Any]:
    """Extract parity-valid nonzero PID indices while retaining their slot layout."""
    found: dict[int, dict[str, Any]] = {}
    for block in _blocks(input_data):
        frames = block.get("frames", ())
        status = decode_status_block(frames)
        if status.get("currentMode") != 0x23 and status.get("dps", {}).get("commandWord") not in {"235E", "005E", "004E"}:
            continue
        for frame in frames:
            fid = _frame_id(frame)
            if fid is None or not 0 <= fid <= 15:
                continue
            for slot, word in _data_words(frame):
                first = word.get("firstByte", word.get("first"))
                second = word.get("secondByte", word.get("second"))
                if first is None or second is None:
                    raw = word.get("rawBytes", ())
                    if len(raw) >= 2:
                        first, second = raw[:2]
                if not isinstance(first, int) or not isinstance(second, int) or first == 0 or not parity_ok(first, second):
                    continue
                pid = first & 0xFF
                item = found.setdefault(pid, {"pid": pid, "hex": f"{pid:02X}", "slots": [], "status": None})
                item["slots"].append({"frame": fid, "slot": slot})
                item["status"] = "known_in_live" if pid in LIVE_PIDS else "known_in_dictionary_only" if pid in DICTIONARY_ONLY_PIDS else "undiscovered_on_sme105"
    return {"pids": [found[pid] for pid in sorted(found)], "slotLayoutPreserved": True,
            "evidenceStatus": "Observed parity-valid nonzero PID index; dictionary status is not discovery evidence"}

# JS-style aliases ease cross-language fixture parity checks.
decodeDmrBlocks = decode_dmr_blocks
decodePidMapBlocks = decode_pid_map_blocks
