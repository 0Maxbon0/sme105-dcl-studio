#!/usr/bin/env python3
"""Walk CART captures and print IW1 ECU-status summaries.

Reads raw.txt / RX transcripts, ro.bin + ro-timestamps.csv, and ZIP members
in place. Frame boundaries come from app/js/frame-inspector.js
(parseRawTranscript). This script does not open a serial port, phone, or
vehicle, and it does not extract archives into the repo.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from ford_dcl.cart_status import (  # noqa: E402
    LHBH1_FLAG_INIT,
    STATUS_IDS,
    align_tx_time,
    extract_commands,
    summarize_cart_status,
)

MAX_TEXT_BYTES = 25 * 1024 * 1024
SKIP_DIR_NAMES = {"__pycache__", ".git", "node_modules"}
META_NAMES = ("metadata.json", "recording-metadata.json")

_RECONSTRUCTOR = r"""
import { parseRawTranscript } from "./app/js/frame-inspector.js";
import { readFileSync } from "node:fs";
const paths = readFileSync(0, "utf8").split("\n").filter(Boolean);
for (const file of paths) {
  try {
    const parsed = parseRawTranscript(readFileSync(file, "utf8"));
    const frames = parsed.frames.map((frame) => ({
      frameId: frame.frameId,
      t_us: frame.t_us,
      periodUs: frame.periodUs,
      words: (frame.words || []).filter((word) => word.slot === 0 || word.slot === 1 || word.slot === 2).map((word) => ({
        slot: word.slot,
        slotName: word.slotName,
        firstByte: word.firstByte,
        secondByte: word.secondByte,
        parityValid: word.parityValid,
        hex: word.hex,
        classification: word.classification,
      })),
    }));
    process.stdout.write(JSON.stringify({
      ok: true,
      frameCount: frames.length,
      rxByteCount: parsed.stats.rxByteCount,
      parityFailureCount: parsed.stats.parityFailureCount,
      headerMissing: parsed.errors.some((error) => error.reason === "NO_DCL_HEADER"),
      frames,
    }) + "\n");
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: String(error && error.message || error) }) + "\n");
  }
}
"""


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def is_transcript(data: bytes) -> bool:
    head = data[:1_000_000]
    return b"RX t_us=" in head or b"RXB " in head or b"\nRX " in head


def named_capture(name: str) -> bool:
    low = name.lower()
    return low.endswith("raw.txt") or low.endswith("usb-bridge.txt") or low.startswith("eec-iv-")


def skip_name(name: str) -> bool:
    low = name.lower()
    return "logcat" in low or low.startswith("dumpsys") or low.endswith(".csv")


def load_metadata(data: bytes | None) -> dict:
    if not data:
        return {}
    try:
        parsed = json.loads(data.decode("utf-8"))
    except (UnicodeError, json.JSONDecodeError):
        return {}
    return parsed if isinstance(parsed, dict) else {}


def reconstruct(paths: list[Path]) -> list[dict]:
    """Reuse frame-inspector parseRawTranscript. One JSON object per path."""
    if not paths:
        return []
    completed = subprocess.run(
        ["node", "--input-type=module", "-e", _RECONSTRUCTOR],
        input=("\n".join(str(path) for path in paths) + "\n").encode("utf-8"),
        cwd=ROOT,
        check=False,
        capture_output=True,
    )
    if completed.returncode != 0 and not completed.stdout:
        raise RuntimeError(completed.stderr.decode("utf-8", "replace")[:500] or "node reconstruct failed")
    rows = []
    for line in completed.stdout.splitlines():
        if not line.strip():
            continue
        rows.append(json.loads(line))
    if len(rows) != len(paths):
        detail = completed.stderr.decode("utf-8", "replace")[:400]
        raise RuntimeError(f"reconstruct returned {len(rows)} of {len(paths)} results {detail}")
    return rows


def _hex4(value) -> str:
    return "-" if value is None else f"{int(value):04X}"


def _modes(summary: dict) -> str:
    return " → ".join(f"{mode:02X}" for mode in summary["collapsedModes"]) or "-"


def _pattern(block: dict) -> str:
    parts = []
    for frame_id, name in STATUS_IDS.items():
        field = block["fields"][name]
        parts.append(f"F{frame_id:X}={field.get('hex') or '--'}")
    return " ".join(parts)


def status_patterns(summary: dict, limit: int = 6) -> list[dict]:
    counts: dict[str, int] = {}
    for block in summary["blocks"]:
        if block["parityValidStatusWords"] <= 0:
            continue
        key = _pattern(block)
        counts[key] = counts.get(key, 0) + 1
    ranked = sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    return [{"count": count, "hex": pattern} for pattern, count in ranked[:limit]]


def merge_commands(text: str, metadata: dict, frames: list[dict], echoes: list[dict]) -> list[dict]:
    commands = extract_commands(text, metadata)
    merged = []
    for command in commands:
        item = dict(command)
        if isinstance(item.get("t_us"), int):
            item["t_us"] = align_tx_time(item["t_us"], frames)
        item["echoCorroborated"] = False
        item["dpsDiscarded"] = None
        merged.append(item)
    for echo in echoes:
        match = next((command for command in merged if command["word"] == echo["word"]), None)
        if match:
            match["echoCorroborated"] = True
            match["dpsDiscarded"] = echo["discarded"]
            # A parity-valid bus echo is the command time. A later pad stamp
            # must not hide a status block that already followed the echo.
            echo_time = echo.get("t_us")
            if echo.get("parityValid") and isinstance(echo_time, int) and (match.get("t_us") is None or echo_time < match["t_us"]):
                match["t_us"] = echo_time
            continue
        merged.append({
            "word": echo["word"],
            "t_us": echo["t_us"] if isinstance(echo.get("t_us"), int) else None,
            "source": "RX_ECHO",
            "variant": None,
            "envelope": True,
            "qualifier": echo["words"][3] if echo.get("words") else None,
            "mode": echo.get("mode"),
            "echoCorroborated": True,
            "dpsDiscarded": echo["discarded"],
        })
    return merged


def refine_align(summary: dict, parsed: dict) -> str:
    if not parsed.get("ok", True):
        return f"frame reconstruction failed: {parsed.get('error', 'unknown')}"
    if parsed.get("rxByteCount", 0) == 0:
        return "no RX/RXB bytes"
    if parsed.get("frameCount", 0) == 0 or parsed.get("headerMissing"):
        return "no CART header aligned (00 00 + ID word)"
    if summary["blockCount"] and summary["completeBlockCount"] == 0 and summary["align"] != "ok":
        return summary["align"] + "; no complete 0..F block"
    return summary["align"]


def build_record(labels: list[str], digest: str, text: str, metadata: dict, frames: list[dict], parsed: dict, note: str = "") -> dict:
    preview = summarize_cart_status(frames)
    commands = merge_commands(text, metadata, frames, preview["echoes"])
    summary = summarize_cart_status(frames, commands)
    summary["align"] = refine_align(summary, parsed)
    return {
        "files": labels,
        "sha256": digest,
        "note": note,
        "variant": metadata.get("variant") or metadata.get("candidateId"),
        "commands": summary["commands"],
        "blockCount": summary["blockCount"],
        "completeBlockCount": summary["completeBlockCount"],
        "parityValidStatusWords": summary["parityValidStatusWords"],
        "parityInvalidStatusWords": summary["parityInvalidStatusWords"],
        "modes": [f"{mode:02X}" for mode in summary["collapsedModes"]],
        "romLhbh1": _hex4(summary["rom"]["lhbh1Majority"]),
        "romLhbh1Count": summary["rom"]["lhbh1Count"],
        "romSwapped": _hex4(summary["rom"]["swappedMajority"]),
        "romPairs": summary["rom"]["parityValidPairs"],
        "romCandidates": [{"value": _hex4(item["value"]), "count": item["count"]} for item in summary["rom"]["candidates"]],
        "romLowBytes": [{"value": f"{item['value']:02X}", "count": item["count"]} for item in summary["rom"]["lowBytes"]],
        "romHighBytes": [{"value": f"{item['value']:02X}", "count": item["count"]} for item in summary["rom"]["highBytes"]],
        "flagCandidates": [{"value": _hex4(item["value"]), "count": item["count"]} for item in summary["flags"]["candidates"]],
        "flagPowerUp": summary["flags"]["powerUpCount"],
        "selfTestComplete": summary["flags"]["selfTestCompleteCount"],
        "selfTestClear": summary["flags"]["selfTestClearCount"],
        "dmrCandidates": [{"value": _hex4(item["value"]), "count": item["count"]} for item in summary["dmr"]["candidates"]],
        "dmrSwapped": [{"value": _hex4(item["value"]), "count": item["count"]} for item in summary["dmr"]["swappedCandidates"]],
        "periods": [{"ms": item["value"], "count": item["count"]} for item in summary["periods"]],
        "patterns": status_patterns(summary),
        "align": summary["align"],
        "flagInit": f"{LHBH1_FLAG_INIT:04X}",
    }


def format_text(record: dict) -> str:
    lines = [f"FILE {record['files'][0]}"]
    lines.extend(f"ALIAS {label}" for label in record["files"][1:])
    lines.append(f"SHA256 {record['sha256']}")
    if record.get("note"):
        lines.append(f"NOTE {record['note']}")
    if record.get("variant"):
        lines.append(f"VARIANT {record['variant']}")
    if not record["commands"]:
        lines.append("COMMAND none")
    for command in record["commands"]:
        lines.append(
            "COMMAND "
            f"variant={command.get('variant') or '-'} word={command.get('word') or '-'} "
            f"source={command.get('source') or '-'} accepted={'yes' if command.get('accepted') else 'no'} "
            f"weak={'yes' if command.get('weak') else 'no'} next={'yes' if command.get('nextModeMatched') else 'no'} "
            f"matches={command.get('matchCount', 0)} "
            f"dps_discarded={command.get('dpsDiscarded')}"
        )
    lines.append(f"BLOCKS {record['blockCount']} complete={record['completeBlockCount']}")
    lines.append(f"STATUS_WORDS valid={record['parityValidStatusWords']} invalid={record['parityInvalidStatusWords']}")
    lines.append("MODES " + (" → ".join(record["modes"]) if record["modes"] else "-"))
    lines.append(
        f"ROM lhbh1={record['romLhbh1']} x{record['romLhbh1Count']} swapped={record['romSwapped']} "
        f"pairs={record['romPairs']} candidates={record['romCandidates']}"
    )
    lines.append(f"FLAGS {record['flagCandidates']} self_test_complete={record['selfTestComplete']} clear={record['selfTestClear']} power_up={record['flagPowerUp']}")
    lines.append(f"DMR {record['dmrCandidates']} swapped={record['dmrSwapped']}")
    period = ", ".join(f"{item['ms']}ms x{item['count']}" for item in record["periods"]) or "-"
    lines.append(f"PERIODS {period}")
    for pattern in record["patterns"]:
        lines.append(f"STATUS_HEX x{pattern['count']} {pattern['hex']}")
    lines.append(f"ALIGN {record['align']}")
    lines.append("BYTE_ORDER LHBH1 low/high (frames 6/8/A then 7/9/B) is unverified on SME-105; swapped is the other assembly")
    return "\n".join(lines)


class _Source:
    def __init__(self, label: str, reader, metadata_reader=None, note: str = "", force: bool = False):
        self.label = label
        self.reader = reader
        self.metadata_reader = metadata_reader or (lambda: b"")
        self.note = note
        self.force = force


def _file_bytes(path: Path) -> bytes:
    if path.name.lower().endswith(".gz"):
        with gzip.open(path, "rb") as handle:
            return handle.read(MAX_TEXT_BYTES + 1)
    return path.read_bytes()


def _metadata_near(path: Path) -> bytes:
    for name in META_NAMES:
        candidate = path.with_name(name)
        if candidate.is_file() and candidate.stat().st_size <= 2_000_000:
            return candidate.read_bytes()
    return b""


def _csv_transcript(directory: Path) -> tuple[bytes, str]:
    csv_path = directory / "ro-timestamps.csv"
    bin_path = directory / "ro.bin"
    rows = []
    for line in csv_path.read_text(encoding="utf-8", errors="replace").splitlines():
        if not line or line.lower().startswith("index,"):
            continue
        parts = line.split(",")
        if len(parts) < 3:
            continue
        rows.append((int(parts[1]), parts[2].strip()))
    note = ""
    if bin_path.is_file() and bin_path.stat().st_size != len(rows):
        note = f"ro.bin length {bin_path.stat().st_size} != ro-timestamps.csv rows {len(rows)}"
    text = "".join(f"RX t_us={stamp} byte={byte}\n" for stamp, byte in rows)
    return text.encode("utf-8"), note


def iter_sources(root: Path):
    root = root.resolve()
    if root.is_file() and root.suffix.lower() == ".zip":
        yield from _zip_sources(root, root.parent)
        return
    if root.is_file():
        yield _Source(root.name, lambda path=root: _file_bytes(path), lambda path=root: _metadata_near(path), force=named_capture(root.name))
        return
    for directory, dirnames, filenames in os.walk(root):
        dirnames[:] = [name for name in dirnames if name not in SKIP_DIR_NAMES]
        folder = Path(directory)
        names = set(filenames)
        text_names = [name for name in filenames if not skip_name(name) and (name.lower().endswith(".txt") or name.lower().endswith(".txt.gz"))]
        has_text_capture = any(named_capture(name) or name.lower().endswith("usb-bridge.txt") for name in text_names)
        if "ro-timestamps.csv" in names and not has_text_capture:
            label = str((folder / "ro-timestamps.csv").relative_to(root))
            def reader(folder=folder):
                text, _note = _csv_transcript(folder)
                return text
            def meta(folder=folder):
                return _metadata_near(folder / "ro-timestamps.csv")
            try:
                note = _csv_transcript(folder)[1]
            except (OSError, ValueError):
                continue
            # reader calls _csv_transcript again; note captured now. Avoid double-read of large csv in note.
            yield _Source(label, reader, meta, note=note, force=True)
        for name in filenames:
            path = folder / name
            if name.lower().endswith(".zip"):
                yield from _zip_sources(path, root)
                continue
            if skip_name(name) or not (name.lower().endswith(".txt") or name.lower().endswith(".txt.gz")):
                continue
            try:
                if path.stat().st_size > MAX_TEXT_BYTES:
                    continue
            except OSError:
                continue
            label = str(path.relative_to(root))
            yield _Source(label, lambda path=path: _file_bytes(path), lambda path=path: _metadata_near(path), force=named_capture(name))


def _zip_sources(path: Path, root: Path):
    try:
        archive = zipfile.ZipFile(path)
    except (OSError, zipfile.BadZipFile):
        return
    try:
        infos = [info for info in archive.infolist() if not info.is_dir()]
    except (OSError, zipfile.BadZipFile):
        archive.close()
        return
    names = {info.filename.replace("\\", "/") for info in infos}
    prefixes_with_text = set()
    for name in names:
        base = name.rsplit("/", 1)[-1]
        if named_capture(base) or base.lower().endswith("usb-bridge.txt"):
            prefixes_with_text.add(name.rsplit("/", 1)[0] if "/" in name else "")
    zip_label = str(path.relative_to(root)) if path.is_relative_to(root) else path.name
    for info in infos:
        member = info.filename.replace("\\", "/")
        if ".." in member.split("/"):
            continue
        base = member.rsplit("/", 1)[-1]
        prefix = member.rsplit("/", 1)[0] if "/" in member else ""
        if skip_name(base):
            continue
        if base.lower() == "ro-timestamps.csv" and prefix not in prefixes_with_text:
            def reader(path=path, member=member):
                with zipfile.ZipFile(path) as bundle:
                    payload = bundle.read(member)
                return _transcript_from_csv_bytes(payload, _zip_sibling(path, prefix, "ro.bin"))
            def meta(path=path, prefix=prefix):
                return _zip_sibling(path, prefix, "metadata.json") or _zip_sibling(path, prefix, "recording-metadata.json")
            yield _Source(f"{zip_label}!{member}", reader, meta, force=True)
            continue
        if not (base.lower().endswith(".txt") or base.lower().endswith(".txt.gz")):
            continue
        if info.file_size > MAX_TEXT_BYTES:
            continue
        def reader(path=path, member=member, base=base):
            with zipfile.ZipFile(path) as bundle:
                payload = bundle.read(member)
            if base.lower().endswith(".gz"):
                payload = gzip.decompress(payload)
            return payload
        def meta(path=path, prefix=prefix):
            return _zip_sibling(path, prefix, "metadata.json") or _zip_sibling(path, prefix, "recording-metadata.json")
        yield _Source(f"{zip_label}!{member}", reader, meta, force=named_capture(base))
    archive.close()


def _zip_sibling(path: Path, prefix: str, name: str) -> bytes:
    member = f"{prefix}/{name}" if prefix else name
    try:
        with zipfile.ZipFile(path) as bundle:
            if member in bundle.namelist():
                return bundle.read(member)
    except (OSError, zipfile.BadZipFile, KeyError):
        return b""
    return b""


def _transcript_from_csv_bytes(payload: bytes, bin_bytes: bytes) -> bytes:
    rows = []
    for line in payload.decode("utf-8", "replace").splitlines():
        if not line or line.lower().startswith("index,"):
            continue
        parts = line.split(",")
        if len(parts) < 3:
            continue
        rows.append(f"RX t_us={int(parts[1])} byte={parts[2].strip()}\n")
    return "".join(rows).encode("utf-8")


def collect(root: Path) -> list[dict]:
    """Hash-deduped capture records. Re-reads each unique transcript once."""
    grouped: dict[str, dict] = {}
    order: list[str] = []
    for source in iter_sources(root):
        try:
            payload = source.reader()
        except (OSError, zipfile.BadZipFile, ValueError, gzip.BadGzipFile):
            continue
        if len(payload) > MAX_TEXT_BYTES:
            continue
        if not source.force and not is_transcript(payload):
            continue
        if source.force and not is_transcript(payload):
            digest = sha256(payload)
            if digest not in grouped:
                grouped[digest] = {"labels": [], "payload": payload, "metadata": load_metadata(source.metadata_reader()), "note": source.note, "empty": True}
                order.append(digest)
            grouped[digest]["labels"].append(source.label)
            continue
        digest = sha256(payload)
        if digest not in grouped:
            grouped[digest] = {
                "labels": [],
                "payload": payload,
                "metadata": load_metadata(source.metadata_reader()),
                "note": source.note,
                "empty": False,
            }
            order.append(digest)
        grouped[digest]["labels"].append(source.label)
    records = []
    chunk: list[str] = []

    def flush() -> None:
        if not chunk:
            return
        temps: list[str] = []
        try:
            paths = []
            print(f"reconstruct {len(chunk)}", file=sys.stderr, flush=True)
            for digest in chunk:
                handle = tempfile.NamedTemporaryFile(prefix="cart-status-", suffix=".txt", delete=False)
                handle.write(grouped[digest]["payload"])
                handle.close()
                temps.append(handle.name)
                paths.append(Path(handle.name))
            for digest, parsed in zip(chunk, reconstruct(paths)):
                item = grouped[digest]
                text = item["payload"].decode("utf-8", "replace")
                item["payload"] = b""
                records.append(build_record(item["labels"], digest, text, item["metadata"], parsed.get("frames") or [], parsed, item["note"]))
        finally:
            for name in temps:
                try:
                    os.unlink(name)
                except OSError:
                    pass
        chunk.clear()

    for digest in order:
        item = grouped[digest]
        if item["empty"]:
            flush()
            records.append({
                "files": item["labels"], "sha256": digest, "note": item["note"],
                "variant": item["metadata"].get("variant"), "commands": [],
                "blockCount": 0, "completeBlockCount": 0,
                "parityValidStatusWords": 0, "parityInvalidStatusWords": 0, "modes": [],
                "romLhbh1": "-", "romLhbh1Count": 0, "romSwapped": "-", "romPairs": 0,
                "romCandidates": [], "romLowBytes": [], "romHighBytes": [],
                "flagCandidates": [], "flagPowerUp": 0, "selfTestComplete": 0, "selfTestClear": 0,
                "dmrCandidates": [], "dmrSwapped": [], "periods": [], "patterns": [],
                "align": "no RX/RXB bytes", "flagInit": f"{LHBH1_FLAG_INIT:04X}",
            })
            continue
        chunk.append(digest)
        if len(chunk) >= 4:
            flush()
    flush()
    return records


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Print CART IW1 status summaries for capture directories")
    parser.add_argument("roots", nargs="+", type=Path)
    parser.add_argument("--jsonl", action="store_true", help="print one JSON object per unique transcript")
    args = parser.parse_args(argv)
    for root in args.roots:
        if not root.exists():
            print(f"FILE {root}\nALIGN path missing", file=sys.stderr)
            continue
        for record in collect(root):
            if args.jsonl:
                print(json.dumps(record, separators=(",", ":")))
            else:
                print(format_text(record))
                print()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
