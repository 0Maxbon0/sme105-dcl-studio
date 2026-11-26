"""Offline parity-checked DMR and PID-map decoding from reconstructed CART blocks."""
from __future__ import annotations

from collections import OrderedDict
from typing import Any, Mapping, Sequence

from .cart_status import decode_status_block, parity_ok

PROFILE_NAMES = frozenset({
    "MEM_PARITY", "MEM", "MEM_OFF0", "DMR", "DMR_REG", "DMR_RAM0", "DMR_RAM1", "DMR_RAM2", "DMR_RAM3", "DMRMAP", "BOTH",
})
PID_SCAN_BASES = {
    "PID_SCAN_1": 0x01,
    "PID_SCAN_2": 0x3D,
    "PID_SCAN_3": 0x79,
    "PID_SCAN_4": 0xB5,
    "PID_SCAN_5": 0xF1,
}
PID_SCAN_NEW_LIST = (
    0x1C, 0x29, 0x2C, 0x31,
    0x41, 0x45, 0x47, 0x48,
    0x58, 0x5C, 0x60, 0x65,
    0x67, 0x69, 0x6A, 0x6B,
    0x6D, 0x6F, 0x70, 0x83,
    0x87, 0x88, 0x89, 0x8F,
    0x91, 0x93, 0x96, 0x99,
    0x9C, 0x9E, 0xA1, 0xA2,
    0xA4, 0xA7, 0xB3, 0xB7,
    0xBD, 0xC9, 0xCB, 0xCD,
    0xCE, 0xD0, 0xD2, 0xD8,
    0xDB, 0xE0, 0xE3, 0xE7,
    0xE8, 0xE9, 0xEB, 0xF8,
)
SME105_AD_LABELS = {
    0x0108: "Observed 2026-11-26: IOCC (PID 0x2E)",
    0x010A: "Observed 2026-11-26: IVCAL (PID 0x0B)",
    0x010C: "Observed 2026-11-26: IECT (PID 0x06)",
    0x010E: "Observed 2026-11-26: IACT (PID 0x05)",
    0x0112: "Observed 2026-11-26: INDS (PID 0x2F)",
    0x0114: "Observed 2026-11-26: IEGO1 (PID 0x08)",
    0x0116: "Observed 2026-11-26: Matches PID 0x1C",
    0x0118: "Observed 2026-11-26: ITP (PID 0x09)",
}
LIVE_PIDS = frozenset((0x01, 0x0F, 0x10, 0x05, 0x06, 0x09, 0x11, 0x03, 0x04, 0x0C, 0x0D, 0x08, 0x18, 0x27, 0x28,
                       0x24, 0x25, 0x2B, 0x2A, 0x15, 0x1A, 0x1B, 0x2F, 0x2E, 0x0B, 0x0E, 0x2D,
                       0x02, 0x07, 0x12, 0x13, 0x17, 0x26, 0x30, 0x32, 0x35, 0x36, 0x37, 0x38))
PID_NAMES = {
    0x01: "N", 0x02: "MAP", 0x03: "BP", 0x04: "SAFTOT", 0x05: "IACT", 0x06: "IECT", 0x07: "IEGR",
    0x08: "IEGO1", 0x09: "ITP", 0x0B: "IVCAL", 0x0C: "FUELPW1", 0x0D: "LAMBSE1", 0x0E: "APT",
    0x0F: "ACT", 0x10: "ECT", 0x11: "VBAT", 0x12: "MAP_FREQ", 0x13: "EGRDC", 0x15: "ISCDTY",
    0x17: "VSBAR", 0x18: "VS", 0x1A: "BITMAP_0", 0x1B: "BITMAP_1", 0x24: "FMEM_FLAGS",
    0x25: "FMEM_FLAG2", 0x26: "MAF", 0x27: "LOAD", 0x28: "KAMRF1", 0x2A: "DSDRPM",
    0x2B: "RATCH", 0x2D: "ATMR1", 0x2E: "IOCC", 0x2F: "INDS", 0x30: "BCSDC", 0x32: "GR_CM",
    0x35: "ETVOCM", 0x36: "TV_PRES", 0x37: "ITOT", 0x38: "PDL",
}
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

def _data_words(frame: Mapping[str, Any]) -> list[tuple[int, int, Mapping[str, Any]]]:
    words = _indexed_words(frame)
    inspector = 0 in words
    frame_t = frame.get("t_us")
    if isinstance(frame_t, (int, float)) and not isinstance(frame_t, bool):
        timed_out: list[tuple[int, int, Mapping[str, Any]]] = []
        used_timing = False
        for word in frame.get("words", ()):
            if not isinstance(word, Mapping) or word.get("slot") == 0:
                continue
            wt = word.get("t_us")
            if not isinstance(wt, (int, float)) or isinstance(wt, bool):
                continue
            used_timing = True
            timed_slot = round((wt - frame_t) / 2500)
            if 3 <= timed_slot <= 16:
                dcl_slot = timed_slot - 1 if inspector else timed_slot
                timed_out.append((dcl_slot, timed_slot - 3, word))
        if used_timing:
            timed_out.sort(key=lambda item: item[1])
            return timed_out
    start = 2 if inspector else 3  # inspector IW0 numbering vs timed CART slot numbering
    return [(slot, slot - start, words[slot]) for slot in sorted(words) if slot >= start]

def _blocks(input_data: Any) -> Sequence[Mapping[str, Any]]:
    if isinstance(input_data, list):
        return input_data if all(isinstance(item, Mapping) and isinstance(item.get("frames"), list) for item in input_data) else ({"frames": input_data},)
    return input_data.get("blocks", ()) if isinstance(input_data, Mapping) else ()

def _offset(profile: str, frame: int, ordinal: int) -> int | None:
    if ordinal < 0 or ordinal >= 4:
        return None
    if profile == "DMR_REG":
        return 0x10 + (frame - 1) * 4 + ordinal if 1 <= frame <= 15 else None
    if profile in {"DMR_RAM0", "DMR_RAM1", "DMR_RAM2", "DMR_RAM3"}:
        return 0x01 + (frame - 1) * 4 + ordinal if 1 <= frame <= 15 else None
    if profile in {"MEM", "MEM_PARITY", "MEM_OFF0"}:
        return frame
    return None

def _base(profile: str, status: Mapping[str, Any]) -> tuple[int | None, str]:
    fixed = {"DMR_REG": 0, "DMR_RAM0": 0x80, "DMR_RAM1": 0x100, "DMR_RAM2": 0x140, "DMR_RAM3": 0x180}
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
            for slot, column, word in _data_words(frame):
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
                offset = _offset(profile, fid, column)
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
            for slot, _column, word in _data_words(frame):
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

def decode_ad_pairs(dmr_values: Any) -> dict[str, Any]:
    """Candidate 10-bit Intel 8061 A/D preview for even/odd byte pairs in 0x0100..0x013F."""
    entries = dmr_values if isinstance(dmr_values, list) else dmr_values.get("values", ()) if isinstance(dmr_values, Mapping) else ()
    by_addr: dict[int, Mapping[str, Any]] = {}
    for item in entries:
        if isinstance(item, Mapping):
            addr = item.get("address")
            if isinstance(addr, int) and not isinstance(addr, bool) and 0x0100 <= addr <= 0x013F:
                by_addr[addr] = item
    evidence = "Candidate 10-bit 8061 A/D interpretation — unverified"
    pairs = []
    for addr in range(0x0100, 0x013F, 2):
        lo_entry = by_addr.get(addr)
        hi_entry = by_addr.get(addr + 1)
        if not lo_entry or not hi_entry:
            continue
        lo = lo_entry.get("lastByte") if lo_entry.get("lastByte") is not None else lo_entry.get("firstByte")
        hi = hi_entry.get("lastByte") if hi_entry.get("lastByte") is not None else hi_entry.get("firstByte")
        if not isinstance(lo, int) or not isinstance(hi, int):
            continue
        lo, hi = lo & 0xFF, hi & 0xFF
        count10 = (hi << 2) | (lo >> 6)
        correlation_label = SME105_AD_LABELS.get(addr, "Unverified candidate")
        pairs.append({
            "address": addr,
            "highAddress": addr + 1,
            "hexAddress": f"0x{addr:04X}..0x{addr + 1:04X}",
            "lo": lo,
            "hi": hi,
            "count10": count10,
            "volts": count10 * 5.0 / 1024.0,
            "lowBitsZero": (lo & 0x3F) == 0,
            "changed": bool(lo_entry.get("changed") or hi_entry.get("changed")),
            "correlationLabel": correlation_label,
            "evidenceStatus": SME105_AD_LABELS.get(addr, evidence),
        })
    return {"pairs": pairs, "evidenceStatus": evidence}

def decode_pid_scan_blocks(input_data: Any, profile_name: str | None = None) -> dict[str, Any]:
    """Decode mode-21H 12-bit slots for PID_SCAN_1..5 and PID_SCAN_NEW (0x01..0xFF)."""
    profile = str(profile_name or (input_data.get("profile", "") if isinstance(input_data, Mapping) else "")).upper()
    is_new_scan = profile == "PID_SCAN_NEW"
    base_pid = PID_SCAN_BASES.get(profile)
    known_profile = is_new_scan or base_pid is not None
    blocks = _blocks(input_data)
    has_load_block = any(decode_status_block(block.get("frames", ())).get("currentMode") == 0x41 for block in blocks)
    map_load_seen = not has_load_block
    stats: dict[int, dict[str, Any]] = {}
    block_results = []
    for block_index, block in enumerate(blocks):
        frames = block.get("frames", ())
        status = decode_status_block(frames)
        mode = status.get("currentMode")
        if mode == 0x41:
            map_load_seen = True
        block_result = {"blockIndex": block_index, "currentMode": mode, "samples": 0, "badParityCount": 0}
        if not known_profile or mode != 0x21 or not map_load_seen:
            block_results.append(block_result)
            continue
        for frame in frames:
            fid = _frame_id(frame)
            if fid is None or not 1 <= fid <= 15:
                continue
            for _slot, column, word in _data_words(frame):
                if not 0 <= column < 4:
                    continue
                slot_index = (fid - 1) * 4 + column
                pid = (PID_SCAN_NEW_LIST[slot_index] if slot_index < len(PID_SCAN_NEW_LIST) else 0x100) if is_new_scan else (base_pid + slot_index)
                if pid > 0xFF:
                    continue
                first = word.get("firstByte", word.get("first"))
                second = word.get("secondByte", word.get("second"))
                raw_bytes = word.get("rawBytes")
                if first is None and isinstance(raw_bytes, (list, tuple)) and raw_bytes:
                    first = raw_bytes[0]
                if second is None and isinstance(raw_bytes, (list, tuple)) and len(raw_bytes) > 1:
                    second = raw_bytes[1]
                if not isinstance(first, int) or not isinstance(second, int):
                    continue
                first, second = first & 0xFF, second & 0xFF
                if not parity_ok(first, second):
                    block_result["badParityCount"] += 1
                    continue
                raw = ((second & 0x0F) << 8) | first
                item = stats.get(pid)
                if item is None:
                    in_live = pid in LIVE_PIDS
                    known_name = PID_NAMES.get(pid)
                    pid_status = "known_in_live" if in_live else "known_in_dictionary_only" if known_name else "undiscovered_on_sme105"
                    item = {
                        "pid": pid,
                        "hex": f"{pid:02X}",
                        "samples": 0,
                        "firstRaw": raw,
                        "lastRaw": raw,
                        "minRaw": raw,
                        "maxRaw": raw,
                        "nonZero": False,
                        "changed": False,
                        "knownName": known_name,
                        "inLive": in_live,
                        "status": pid_status,
                    }
                    stats[pid] = item
                item["samples"] += 1
                block_result["samples"] += 1
                item["lastRaw"] = raw
                item["minRaw"] = min(item["minRaw"], raw)
                item["maxRaw"] = max(item["maxRaw"], raw)
                if raw != 0:
                    item["nonZero"] = True
                item["changed"] = item["minRaw"] != item["maxRaw"]
        block_results.append(block_result)
    pids = [stats[pid] for pid in sorted(stats)]
    return {
        "profile": profile if known_profile else (profile or None),
        "blocks": block_results,
        "pids": pids,
        "nonZeroPids": [item for item in pids if item["nonZero"]],
        "newNonZeroPids": [item for item in pids if item["nonZero"] and not item["inLive"]],
        "evidenceStatus": "Observed raw 12-bit mode-21H slots; unknown PIDs are unscaled",
    }

# JS-style aliases ease cross-language fixture parity checks.
decodeDmrBlocks = decode_dmr_blocks
decodePidMapBlocks = decode_pid_map_blocks
decodeAdPairs = decode_ad_pairs
decodePidScanBlocks = decode_pid_scan_blocks
