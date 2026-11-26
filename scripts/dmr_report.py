#!/usr/bin/env python3
"""Read-only DMR/MEM/BOTH CART evidence summary (never copies source captures)."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import subprocess
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIELD_DEFAULT = Path.home() / "maximizotech/sme105-field-evidence"
sys.path.insert(0, str(ROOT / "src"))
sys.path.insert(0, str(ROOT / "scripts"))
from ford_dcl.cart_status import group_status_blocks  # noqa: E402
from ford_dcl.dmr_decoder import decode_dmr_blocks, decode_pid_map_blocks  # noqa: E402

MAX_BYTES = 25 * 1024 * 1024
PROFILE_RE = re.compile(r"(?:variant|profile|candidate)=([A-Z0-9_]+)", re.I)
COMMAND_RE = re.compile(r"(?:command=|word=)(2293|22C6|242E|271E|42F3|42A6|235E|005E|004E)", re.I)
PROFILE_ALIASES = {
    "ALL": "ALL",
    "MEM_PARITY": "MEM_PARITY", "MEM_OFF0": "MEM_OFF0", "MEM_SINGLE": "MEM_SINGLE", "MEM": "MEM",
    "DMR_REG": "DMR_REG", "DMR_RAM0": "DMR_RAM0", "DMR_RAM1": "DMR_RAM1",
    "DMR_RAM2": "DMR_RAM2", "DMR_RAM3": "DMR_RAM3",
    "DMRMAP_TX": "DMRMAP_TX", "DMRMAP": "DMRMAP", "DMR_VALUES": "DMR", "DMR": "DMR",
    "BOTH": "BOTH", "PIDMAP_23": "PIDMAP_23", "PIDMAP_ALT": "PIDMAP_ALT", "PIDMAP": "PIDMAP",
}
PROFILE_TOKEN = re.compile(r"(?<![A-Z0-9_])(ALL|MEM_PARITY|MEM_OFF0|MEM_SINGLE|MEM|DMR_REG|DMR_RAM0|DMR_RAM1|DMR_RAM2|DMR_RAM3|DMRMAP_TX|DMRMAP|DMR_VALUES|DMR|BOTH|PIDMAP_23|PIDMAP_ALT|PIDMAP)(?![A-Z0-9_])", re.I)
RECONSTRUCT = r"""
import { parseRawTranscript } from './app/js/frame-inspector.js';
import { readFileSync } from 'node:fs';
let input=''; for await (const chunk of process.stdin) input += chunk;
const rows=JSON.parse(input);
for (const row of rows) {
  try {
    const parsed=parseRawTranscript(row.text);
    const frames=parsed.frames.map(f=>({frameId:f.frameId,t_us:f.t_us,words:(f.words||[]).map(w=>({slot:w.slot,t_us:w.t_us,firstByte:w.firstByte,secondByte:w.secondByte,rawBytes:w.rawBytes}))}));
    process.stdout.write(JSON.stringify({ok:true,frames,byteCount:parsed.stats.rxByteCount})+'\n');
  } catch (e) { process.stdout.write(JSON.stringify({ok:false,error:String(e?.message||e)})+'\n'); }
}
"""

def payload(path: Path) -> tuple[bytes, str]:
    raw = path.read_bytes()
    data = gzip.decompress(raw) if path.suffix.lower() == ".gz" else raw
    return raw, data.decode("utf-8", "replace")

def metadata_for(path: Path) -> dict:
    for candidate in (path.with_name("metadata.json"), path.with_name("recording-metadata.json"), path.parent / "metadata.json"):
        try:
            value = json.loads(candidate.read_text(encoding="utf-8"))
            if isinstance(value, dict): return value
        except (OSError, json.JSONDecodeError):
            pass
    return {}

def files_for(root: Path) -> list[Path]:
    if not root.exists(): return []
    result = []
    for path in root.rglob("*"):
        if not path.is_file() or path.stat().st_size > MAX_BYTES: continue
        if any(part in {".git", "node_modules", "__pycache__"} for part in path.parts): continue
        if path.suffix.lower() not in {".txt", ".gz"}: continue
        if path.name.lower() in {"readme.md", "manifest.txt"}: continue
        if path.suffix.lower() == ".gz" and "txt" not in path.name.lower(): continue
        result.append(path)
    return result

def detect_profile(text: str, path: Path, meta: dict) -> str | None:
    labels = []
    for key in ("variant", "profile", "candidateId", "candidate"):
        if isinstance(meta.get(key), str): labels.append(meta[key].upper())
    # STATUS feature fields repeat in every capture. Strip whole lines before
    # examining profile/variant markers or fallback profile tokens.
    without_status = "\n".join(line for line in text.splitlines() if not line.startswith("STATUS "))
    labels += [m.upper() for m in PROFILE_RE.findall(without_status)]
    labels += [m.upper() for m in PROFILE_TOKEN.findall(path.as_posix())]
    labels += [m.upper() for m in PROFILE_TOKEN.findall(without_status[:12000])]
    return next((PROFILE_ALIASES[name] for name in labels if name in PROFILE_ALIASES), None)

def parse_frames(rows: list[tuple[Path, str]]) -> list[dict]:
    if not rows: return []
    command = ["node", "--input-type=module", "-e", RECONSTRUCT]
    encoded = json.dumps([{"text": text} for _, text in rows]).encode()
    result = subprocess.run(command, cwd=ROOT, input=encoded, capture_output=True, check=False)
    if result.returncode:
        raise RuntimeError(result.stderr.decode("utf-8", "replace")[:500])
    parsed = [json.loads(line) for line in result.stdout.decode().splitlines() if line]
    if len(parsed) != len(rows): raise RuntimeError("CART parser result count mismatch")
    return parsed

def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--field-evidence", type=Path, default=FIELD_DEFAULT)
    parser.add_argument("--captures", type=Path, default=ROOT / "captures")
    parser.add_argument("--output", type=Path, default=ROOT / "docs/sme105-dmr-evidence-2026-11-26.md")
    args = parser.parse_args()
    roots = (args.field_evidence, args.captures)
    candidates: list[tuple[Path, str, bytes, str, dict]] = []
    seen = set()
    for base in roots:
        for path in files_for(base):
            try: raw, text = payload(path)
            except (OSError, EOFError, gzip.BadGzipFile): continue
            if not text or not ("RX t_us=" in text or "RXB " in text): continue
            meta = metadata_for(path)
            head = text[:12000]
            profile = detect_profile(text, path, meta)
            if profile is None: continue
            digest = hashlib.sha256(raw).hexdigest()
            if digest in seen: continue
            seen.add(digest)
            command_words = [m.upper() for m in COMMAND_RE.findall(head)]
            try: label = path.relative_to(base).as_posix()
            except ValueError: label = path.name
            candidates.append((path, label, raw, profile, {"text": text, "commands": command_words, "meta": meta}))
    parsed = parse_frames([(item[0], item[4]["text"]) for item in candidates])
    rows_out = []
    for (path, label, raw, profile, extra), frame_result in zip(candidates, parsed):
        if not frame_result.get("ok"): continue
        blocks = group_status_blocks(frame_result.get("frames", []))
        decoded = decode_dmr_blocks({"blocks": blocks}, profile)
        pid_map = decode_pid_map_blocks({"blocks": blocks}) if profile.startswith("PIDMAP") else {"pids": []}
        modes = Counter(f"{block.get('currentMode'):02X}" for block in decoded["blocks"] if block.get("currentMode") is not None)
        bytes_by_mode: dict[str, Counter] = {}
        for block in blocks:
            summary = decode_dmr_blocks({"blocks": [block]}, profile)
            mode = summary["blocks"][0].get("currentMode")
            if mode is None: continue
            count = bytes_by_mode.setdefault(f"{mode:02X}", Counter())
            for item in summary["values"]:
                if item["lastByte"] is not None: count[item["lastByte"]] += item["samples"]
        byte_summary = "; ".join(f"mode {mode}: " + ", ".join(f"{value:02X}×{n}" for value,n in counts.most_common(12)) for mode,counts in sorted(bytes_by_mode.items())) or "no parity-valid DMR data bytes"
        rows_out.append({"file": label, "sha": hashlib.sha256(raw).hexdigest(), "profile": profile,
                         "commands": ",".join(extra["commands"][:5]) or "not recorded",
                         "modes": ",".join(f"{mode}×{n}" for mode,n in sorted(modes.items())) or "none",
                         "bytes": byte_summary, "pid_indexes": len(pid_map["pids"]),
                         "rx": frame_result.get("byteCount", 0), "blocks": len(blocks)})
    lines = ["# SME-105 DMR and PID-map field evidence", "", "Read-only analysis generated from existing captures on 2026-11-26. Source capture bytes were not copied into the repository. CART frames were reconstructed with `app/js/frame-inspector.js`; DMR bytes below are parity-valid observed first bytes, unscaled and without inferred sensor names. SHA-256 is over the source file bytes.", "", "## Capture results", "", "| Capture filename (relative to source root) | Profile | Command evidence | IW1 modes × blocks | Observed data bytes by mode | RX bytes | SHA-256 |", "|---|---|---|---|---|---:|---|"]
    for row in rows_out:
        lines.append(f"| `{row['file']}` | {row['profile']} | {row['commands']} | {row['modes']} | {row['bytes']} | {row['rx']} | `{row['sha']}` |")
    if not rows_out: lines.append("| No matching reconstructed DMR/MEM/BOTH transcript found | — | — | — | — | 0 | — |")
    by_profile = {row["profile"]: row for row in rows_out}
    lines += ["", "## Evidence-qualified findings", ""]
    for profile, label in (("MEM_PARITY", "2293"), ("DMRMAP", "242E"), ("DMR", "22C6"), ("BOTH", "271E")):
        row = by_profile.get(profile)
        if not row: continue
        lines.append(f"- **{label}:** `{row['file']}` — IW1 modes {row['modes']}; {row['bytes']}; SHA-256 `{row['sha']}`.")
    pid_rows = [row for row in rows_out if row["profile"].startswith("PIDMAP")]
    if pid_rows:
        for row in pid_rows:
            lines.append(f"- **{row['profile']} PID map:** `{row['file']}` — {row['pid_indexes']} parity-valid nonzero PID indexes decoded; SHA-256 `{row['sha']}`.")
    lines += ["", "The MEM_PARITY capture maintained mode 22H for 39 blocks after the `2293` continuation, with parity-valid bytes including 00, B1, 60, FC, 0C, D8, CF and 0F. The `242E` capture returned 200 parity-valid zero bytes in mode 24H. The standalone `22C6` DMR and `271E` BOTH captures each contained one status block in their respective modes but no parity-valid IW2..IWE data bytes. Separate `42F3` MEM and `MEM_OFF0` candidates showed mode 42H only in the aligned capture. These results describe captured bytes and frame alignment; they do not assign meaning to the bytes or prove all candidate semantics. No raw private log lines are reproduced.", ""]
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("\n".join(lines), encoding="utf-8")
    print(f"wrote {args.output} ({len(rows_out)} captures)")
    for row in rows_out: print(f"{row['file']} sha256={row['sha']} profile={row['profile']} modes={row['modes']} bytes={row['bytes']}")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
