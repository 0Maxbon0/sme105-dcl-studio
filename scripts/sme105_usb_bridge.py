"""Interactive, evidence-preserving USB terminal for the SME-105 ESP32 bridge.

All vehicle timing, DCL signalling, and UART receive timestamps belong to
the firmware. This host only issues a small fixed command vocabulary and
stores the receiver's reported raw octets. It never interprets DTCs.
"""

from __future__ import annotations

import argparse
import hashlib
import os
import re
import socket
import stat
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Protocol

import serial

ROOT = Path(__file__).resolve().parents[1]
BAUD = 115200
TCP_PORT = 8765
DEFAULT_TOKEN_FILE = Path("~/.config/sme105/bridge-token").expanduser()
TOKEN_HEX = re.compile(rb"^[0-9a-fA-F]{32}$")
COMMANDS = (
    "STATUS", "PINS", "TX2_BENCH", "LISTEN", "HELLO", "OBSERVE",
    "REQUEST_A4", "REQUEST_0E", "REQUEST_KOEO", "REQUEST_KOER",
    "REQUEST_LIVE", "REQUEST_LIVE2", "REQUEST_LIVE3", "REQUEST_ALL",
    "REQUEST_CLR", "REQUEST_OFF",
    "REQUEST_ECU_STATUS", "REQUEST_PIDMAP", "REQUEST_PIDMAP_ALT", "REQUEST_PIDMAP_23",
    "REQUEST_DMRMAP", "REQUEST_DMRMAP_TX", "REQUEST_DMR", "REQUEST_DMR_REG",
    "REQUEST_DMR_RAM0", "REQUEST_DMR_RAM1", "REQUEST_DMR_RAM2", "REQUEST_DMR_RAM3",
    "REQUEST_PID_SCAN_1", "REQUEST_PID_SCAN_2", "REQUEST_PID_SCAN_3",
    "REQUEST_PID_SCAN_4", "REQUEST_PID_SCAN_5", "REQUEST_PID_SCAN_NEW",
    "REQUEST_BOTH", "REQUEST_PIDMAP_TX",
    "REQUEST_PID_VALUES", "REQUEST_MEM", "REQUEST_MEM_OFF0", "REQUEST_MEM_SINGLE",
    "REQUEST_MEM_PARITY", "REQUEST_KOEO_ALT", "REQUEST_CLEAR_A1", "REQUEST_CLEAR_F4",
    "REQUEST_CHANGE_BAUD", "REQUEST_STOP_PID_FLOW",
    "RMT_DUMP", "DE_BENCH", "STOP", "RESET_IDLE", "REBOOT", "EXIT",
)
CAR_TRANSMIT = frozenset((
    "OBSERVE",
    "REQUEST_A4", "REQUEST_0E", "REQUEST_KOEO", "REQUEST_KOER",
    "REQUEST_LIVE", "REQUEST_LIVE2", "REQUEST_LIVE3", "REQUEST_ALL",
    "REQUEST_CLR", "REQUEST_OFF",
    "REQUEST_ECU_STATUS", "REQUEST_PIDMAP", "REQUEST_PIDMAP_ALT", "REQUEST_PIDMAP_23",
    "REQUEST_DMRMAP", "REQUEST_DMRMAP_TX", "REQUEST_DMR", "REQUEST_DMR_REG",
    "REQUEST_DMR_RAM0", "REQUEST_DMR_RAM1", "REQUEST_DMR_RAM2", "REQUEST_DMR_RAM3",
    "REQUEST_PID_SCAN_1", "REQUEST_PID_SCAN_2", "REQUEST_PID_SCAN_3",
    "REQUEST_PID_SCAN_4", "REQUEST_PID_SCAN_5", "REQUEST_PID_SCAN_NEW",
    "REQUEST_BOTH", "REQUEST_PIDMAP_TX",
    "REQUEST_PID_VALUES", "REQUEST_MEM", "REQUEST_MEM_OFF0", "REQUEST_MEM_SINGLE",
    "REQUEST_MEM_PARITY", "REQUEST_KOEO_ALT", "REQUEST_CLEAR_A1", "REQUEST_CLEAR_F4",
    "REQUEST_CHANGE_BAUD", "REQUEST_STOP_PID_FLOW",
))
WIRE_COMMANDS = frozenset((
    "HELLO", "HELP", "PINS", "STATUS", "BLE_STATUS", "TX2_BENCH", "LISTEN_9600", "OBSERVE",
    "ARM_A4", "READ_A4", "ARM_0E", "READ_0E", "ARM_KOEO", "READ_KOEO",
    "ARM_KOER", "READ_KOER", "ARM_LIVE", "READ_LIVE", "ARM_LIVE2", "READ_LIVE2",
    "ARM_LIVE3", "READ_LIVE3", "ARM_ALL", "READ_ALL", "ARM_CLR", "READ_CLR",
    "ARM_OFF", "READ_OFF",
    "ARM_ECU_STATUS", "READ_ECU_STATUS", "ARM_PIDMAP", "READ_PIDMAP",
    "ARM_PIDMAP_ALT", "READ_PIDMAP_ALT", "ARM_PIDMAP_23", "READ_PIDMAP_23",
    "ARM_DMRMAP", "READ_DMRMAP", "ARM_DMRMAP_TX", "READ_DMRMAP_TX",
    "ARM_DMR", "READ_DMR", "ARM_DMR_REG", "READ_DMR_REG",
    "ARM_DMR_RAM0", "READ_DMR_RAM0", "ARM_DMR_RAM1", "READ_DMR_RAM1",
    "ARM_DMR_RAM2", "READ_DMR_RAM2", "ARM_DMR_RAM3", "READ_DMR_RAM3",
    "ARM_PID_SCAN_1", "READ_PID_SCAN_1", "ARM_PID_SCAN_2", "READ_PID_SCAN_2",
    "ARM_PID_SCAN_3", "READ_PID_SCAN_3", "ARM_PID_SCAN_4", "READ_PID_SCAN_4",
    "ARM_PID_SCAN_5", "READ_PID_SCAN_5", "ARM_PID_SCAN_NEW", "READ_PID_SCAN_NEW",
    "ARM_BOTH", "READ_BOTH", "ARM_PIDMAP_TX", "READ_PIDMAP_TX",
    "ARM_PID_VALUES", "READ_PID_VALUES", "ARM_MEM", "READ_MEM",
    "ARM_MEM_OFF0", "READ_MEM_OFF0", "ARM_MEM_SINGLE", "READ_MEM_SINGLE",
    "ARM_MEM_PARITY", "READ_MEM_PARITY", "ARM_KOEO_ALT", "READ_KOEO_ALT",
    "ARM_CLEAR_A1", "READ_CLEAR_A1", "ARM_CLEAR_F4", "READ_CLEAR_F4",
    "ARM_CHANGE_BAUD", "READ_CHANGE_BAUD", "ARM_STOP_PID_FLOW", "READ_STOP_PID_FLOW",
    "RMT_DUMP", "DE_BENCH", "STOP", "RESET_IDLE", "REBOOT",
))
# Firmware faultAllowsRearm: idle, BAD_IDLE, handshake failures, CART_INIT,
# HOST_STOP, CAPTURE_TIMEOUT. Pad/DE/phase/overflow stay denied.
REARM_FAULTS = ("0", "1", "2", "3", "4", "5", "15", "16")
# LHBH1 ch.13 DPS: module select 001, offline map FFF, DIAGMODE + frame length, qualifier.
REQUEST_WORDS = {
    "A4": ("01B0", "FF5F", "26A4", "00A0"),
    "0E": ("01B0", "FF5F", "260E", "00A0"),
    "KOEO": ("01B0", "FF5F", "253E", "00A0"),
    "KOER": ("01B0", "FF5F", "253E", "00A0"),
    "LIVE": ("01B0", "FF5F", "21F6", "00A0"),
    "LIVE2": ("01B0", "FF5F", "21F6", "00A0"),
    "LIVE3": ("01B0", "FF5F", "21F6", "00A0"),
    "ALL": ("01B0", "FF5F", "21F6", "00A0"),
    "CLR": ("01B0", "FF5F", "0291", "00A0"),
    "OFF": ("01B0", "FF5F", "80CE", "7F20"),
    "ECU_STATUS": ("01B0", "FF5F", "0381", "00A0"),
    "PIDMAP": ("01B0", "FF5F", "005E", "00A0"),
    "DMRMAP": ("01B0", "FF5F", "242E", "00A0"),
    "DMR": ("01B0", "FF5F", "22C6", "00A0"),
    "BOTH": ("01B0", "FF5F", "271E", "00A0"),
    "PIDMAP_ALT": ("01B0", "FF5F", "004E", "00A0"),
    "PIDMAP_23": ("01B0", "FF5F", "235E", "00A0"),
    "DMRMAP_TX": ("01B0", "FF5F", "42A6", "00A0"),
    "PIDMAP_TX": ("01B0", "FF5F", "4196", "00A0"),
    "PID_VALUES": ("01B0", "FF5F", "21F6", "00A0"),
    "DMR_REG": ("01B0", "FF5F", "42A6", "00A0"),
    "DMR_RAM0": ("01B0", "FF5F", "42A6", "00A0"),
    "DMR_RAM1": ("01B0", "FF5F", "42A6", "00A0"),
    "DMR_RAM2": ("01B0", "FF5F", "42A6", "00A0"),
    "DMR_RAM3": ("01B0", "FF5F", "42A6", "00A0"),
    "PID_SCAN_1": ("01B0", "FF5F", "4196", "00A0"),
    "PID_SCAN_2": ("01B0", "FF5F", "4196", "00A0"),
    "PID_SCAN_3": ("01B0", "FF5F", "4196", "00A0"),
    "PID_SCAN_4": ("01B0", "FF5F", "4196", "00A0"),
    "PID_SCAN_5": ("01B0", "FF5F", "4196", "00A0"),
    "PID_SCAN_NEW": ("01B0", "FF5F", "4196", "00A0"),
    "MEM": ("01B0", "FF5F", "42F3", "00A0"),
    "MEM_OFF0": ("01B0", "FF5F", "42F3", "00A0"),
    "MEM_SINGLE": ("01B0", "FF5F", "42F3", "00A0"),
    "MEM_PARITY": ("01B0", "FF5F", "42F3", "00A0"),
    "KOEO_ALT": ("01B0", "FF5F", "2594", "00A0"),
    "CLEAR_A1": ("01B0", "FF5F", "01A1", "00A0"),
    "CLEAR_F4": ("01B0", "FF5F", "01F4", "00A0"),
    "CHANGE_BAUD": ("01B0", "FF5F", "8174", "00A0"),
    "STOP_PID_FLOW": ("01B0", "FF5F", "411E", "00A0"),
}
SOURCE_WORDS = "01B0 FF5F 26A4 00A0"
V5_GPIO17_WORDS = "6DCC 29E9 6C3C 9847"
MAX_LINE = 2048
RX_RECORD = re.compile(rb"^RX t_us=(\d{1,10}) byte=([0-9A-F]{2})(?: seq=(\d{1,20}))?$")
KEY_VALUE = re.compile(rb"^[A-Za-z_][A-Za-z0-9_]*=[A-Za-z0-9_./:-]+$")
HELLO_REPLY = b"HELLO SME105_USB_BRIDGE_V1 protocol=1 usb_baud=115200 no_auto_tx=1"
PINS_REPLY = (b"PINS ro16=GPIO16_UART1 de18=GPIO18_RMT2..5 "
              b"di17=GPIO17_UART2_TX+PAD_RX no_arbitrary_tx=1")
ARM_EVENT = re.compile(
    rb"^EVENT read_armed variant=([A-Z0-9_]+) valid_ms=15000 no_tx_yet=1$"
)
TX2_BENCH_TIMEOUT = 15.0
TX2_REF = re.compile(
    rb"^TX2_BENCH_REF frame=([01]) bytes=11 uart_baud=2400 de_low=1 external_bus_disabled=1$"
)
TX2_BEGIN = re.compile(
    rb"^TX2_BENCH_BEGIN gpio17_pad_rx=1 de18=LOW reference_2400_frames=2 "
    rb"config_9600=1 source=AHB_FIFO clk_div=0x[0-9A-F]{1,8} "
    rb"uart_conf0=0x[0-9A-F]{1,8}$"
)
TX2_WORD = re.compile(
    rb"^TX2_BENCH_WORD slot=([0-3]) expected=([0-9A-F]{4}) observed=([0-9A-F]{4}) "
    rb"rx_count=(\d{1,3}) rx_count_mid=(\d{1,3}) rx_count_after=(\d{1,3}) "
    rb"rx_mem_before=0x[0-9A-F]{1,8} rx_mem_mid=0x[0-9A-F]{1,8} "
    rb"rx_mem_after=0x[0-9A-F]{1,8} raw_flags=0x([0-9A-F]{1,8}) "
    rb"done=([01]) elapsed_us=(\d{1,7}) de_low=([01]) match=([01])$"
)
TX2_RMT = re.compile(rb"^TX2_BENCH_RMT scope=GPIO17 source=RMT_COMPLETE_PACKET items=(\d{1,2})$")
TX2_RMT_DECODE = b"TX2_BENCH_RMT_DECODE expected=01B0 match=1"
TX2_RMT_EDGE = re.compile(
    rb"^TX2_BENCH_RMT_EDGE i=(\d{1,2}) l0=([01]) d0_us=(\d{1,5}) "
    rb"l1=([01]) d1_us=(\d{1,5})$"
)
TX2_END = (
    b"TX2_BENCH_END result=PASS_LOCAL_PAD completed=4 DE=LOW "
    b"no_rmt_start=1 ecu_tx=0 no_auto_retry=1"
)


class BridgeError(RuntimeError):
    """Untrusted bridge identity, truncated capture, or uncertain command."""


def strict_fields(line: bytes, prefix: bytes) -> dict[bytes, bytes]:
    """Parse a bounded, unique key/value record without order assumptions."""
    if not line.startswith(prefix + b" ") or len(line) > MAX_LINE:
        raise BridgeError("malformed evidence record")
    fields: dict[bytes, bytes] = {}
    for token in line[len(prefix) + 1:].split(b" "):
        if not KEY_VALUE.fullmatch(token):
            raise BridgeError("malformed evidence field")
        key, value = token.split(b"=", 1)
        if key in fields:
            raise BridgeError("duplicate evidence field")
        fields[key] = value
    return fields


def uint_field(fields: dict[bytes, bytes], key: bytes, maximum: int = 0xffffffff) -> int:
    value = fields.get(key, b"")
    if not re.fullmatch(rb"[0-9]{1,10}", value) or int(value) > maximum:
        raise BridgeError("missing/invalid evidence integer: " + key.decode())
    return int(value)


def boot_id_field(fields: dict[bytes, bytes], key: bytes = b"boot_id") -> bytes:
    """Validate boot_id as either 8-char uppercase hex (v33+) or decimal uint32 (v24..v32)."""
    value = fields.get(key, b"")
    if re.fullmatch(rb"[0-9A-F]{8}", value):
        return value
    if re.fullmatch(rb"[0-9]{1,10}", value) and int(value) <= 0xffffffff:
        return value
    raise BridgeError("missing/invalid evidence boot_id: " + key.decode())


class SessionWitness:
    """Single session TX provenance, separate from its actual termination reason.

    Legacy reads remain explicitly LEGACY_UNVERIFIED. A version marker in
    STATUS, START, PAD or END permanently requires the full v24 contract.
    No missing versioned witness can fall back to legacy acceptance.
    """

    PAD_BASE = {b"slot", b"expected", b"observed", b"tx_us", b"done_us", b"match"}
    VERSION = {b"evidence", b"epoch", b"boot_id"}
    PAD_VERSION = VERSION | {b"tx_seq", b"block", b"complete"}
    END_BASE = {b"reason", b"ro_bytes", b"ro_lost", b"uart_errors", b"pad_verified",
                b"words_started", b"ecu_verified", b"dtc_verified", b"DE"}
    END_VERSION = VERSION | {b"witness_started", b"witness_verified"}

    def __init__(self, variant: str | None = None, *, require_versioned: bool = False):
        self.variant = variant
        self.versioned = require_versioned
        self.started = False
        self.ended = False
        self.kind: bytes | None = None
        self.identity: tuple[int, bytes] | None = None
        self.pads: dict[int, dict[bytes, bytes]] = {}
        self.last_end: dict[bytes, bytes] | None = None
        self.witness_status = "LEGACY_UNVERIFIED"

    def start(self, line: bytes) -> None:
        if self.started:
            raise BridgeError("duplicate/stale session start")
        fields = strict_fields(line, b"EVENT")
        self.kind = fields.get(b"session")
        if self.kind not in (b"READ_CANDIDATE", b"LISTEN_9600", b"OBSERVE", b"OFFLINE_JOIN"):
            raise BridgeError("unknown session kind")
        self.versioned |= bool(set(fields) & self.VERSION)
        if self.versioned and self.kind in (b"READ_CANDIDATE", b"OFFLINE_JOIN"):
            expected = {b"session", b"epoch", b"boot_id"}
            if self.kind == b"OFFLINE_JOIN":
                expected.add(b"no_handshake")
            if b"session_id" in fields:
                if not re.fullmatch(rb"[0-9A-F]{8}", fields[b"session_id"]):
                    raise BridgeError("invalid session_id")
                expected.add(b"session_id")
            if (set(fields) != expected or
                    (self.kind == b"OFFLINE_JOIN" and fields.get(b"no_handshake") != b"1")):
                raise BridgeError("incomplete versioned session identity")
            self.identity = (uint_field(fields, b"epoch"), boot_id_field(fields, b"boot_id"))
        self.started = True

    def pad(self, line: bytes) -> None:
        if not self.started or self.ended or self.kind not in (b"READ_CANDIDATE", b"OFFLINE_JOIN"):
            raise BridgeError("unsolicited/stale GPIO17 pad witness")
        fields = strict_fields(line, b"TX_PAD")
        self.versioned |= bool(set(fields) & self.PAD_VERSION)
        expected_keys = self.PAD_BASE | (self.PAD_VERSION if self.versioned else set())
        if set(fields) != expected_keys:
            raise BridgeError("missing/unknown GPIO17 pad witness fields")
        slot = uint_field(fields, b"slot", 3)
        if slot in self.pads:
            raise BridgeError("duplicate GPIO17 pad slot")
        words = REQUEST_WORDS.get(self.variant or "")
        # v24 reports the first map-loading block, not a later steady block.
        expected = words[slot] if words else None
        if slot == 2 and ((self.versioned and self.variant in ("LIVE", "LIVE2", "LIVE3", "ALL")) or
                          (self.variant == "ALL" and fields[b"expected"] == b"4196")):
            expected = "4196"
        if (not words or not re.fullmatch(rb"[0-9A-F]{4}", fields[b"expected"]) or
                fields[b"expected"].decode() != expected or fields[b"observed"] != fields[b"expected"] or fields[b"match"] != b"1"):
            raise BridgeError("GPIO17 pad TX mismatch")
        elapsed = (uint_field(fields, b"done_us") - uint_field(fields, b"tx_us")) & 0xffffffff
        if not 0 < elapsed < 1000000:
            raise BridgeError("invalid GPIO17 pad completion timestamps")
        if self.versioned:
            identity = (uint_field(fields, b"epoch"), boot_id_field(fields, b"boot_id"))
            if (fields[b"evidence"] != b"2" or not self.identity or identity != self.identity or
                    uint_field(fields, b"tx_seq") != slot + 1 or uint_field(fields, b"block") != 0 or fields[b"complete"] != b"1"):
                raise BridgeError("foreign/incomplete GPIO17 pad provenance")
        self.pads[slot] = fields

    def end(self, line: bytes, actual_rx: int) -> dict[bytes, bytes]:
        if not self.started or self.ended:
            raise BridgeError("missing session start or duplicate END")
        fields = strict_fields(line, b"END")
        self.versioned |= bool(set(fields) & self.END_VERSION)
        if set(fields) != self.END_BASE | (self.END_VERSION if self.versioned else set()):
            raise BridgeError("malformed/untrusted END fields")
        self.last_end = fields  # Retain original reason/counters, even for a failed check.
        uint_field(fields, b"reason", 19)
        if uint_field(fields, b"ro_bytes") != actual_rx:
            raise BridgeError(f"END RX count mismatch: firmware={uint_field(fields, b'ro_bytes')}, USB={actual_rx}")
        if uint_field(fields, b"ro_lost") or uint_field(fields, b"uart_errors"):
            raise BridgeError("firmware lost UART RX evidence")
        if fields[b"DE"] != b"LOW" or any(fields[key] not in (b"0", b"1") for key in (b"ecu_verified", b"dtc_verified")):
            raise BridgeError("invalid END safety/diagnostic flags")
        pad_count, word_count = uint_field(fields, b"pad_verified", 4), uint_field(fields, b"words_started", 4)
        if self.kind in (b"READ_CANDIDATE", b"OFFLINE_JOIN"):
            if set(self.pads) != {0, 1, 2, 3} or pad_count != word_count:
                raise BridgeError("one or more UART2 words lack GPIO17 pad confirmation")
            if self.versioned:
                started, verified = uint_field(fields, b"witness_started"), uint_field(fields, b"witness_verified")
                if (fields[b"evidence"] != b"2" or not self.identity or
                        (uint_field(fields, b"epoch"), boot_id_field(fields, b"boot_id")) != self.identity or
                        started != verified or started < 4 or
                        any(set(p) != self.PAD_BASE | self.PAD_VERSION for p in self.pads.values())):
                    raise BridgeError("missing/inconsistent cumulative session witness")
                self.witness_status = "SESSION_BOUND"
        elif self.pads or pad_count or word_count:
            raise BridgeError("passive session reports unexpected transmit evidence")
        elif self.versioned:
            # v24 passive sessions have no active-read witness to certify.
            if fields[b"evidence"] != b"2" or uint_field(fields, b"witness_started") or uint_field(fields, b"witness_verified"):
                raise BridgeError("unexpected passive cumulative witness")
            uint_field(fields, b"epoch"); boot_id_field(fields, b"boot_id")
        self.ended = True
        return fields


class Tx2BenchWitness:
    """Ordered, single-use proof of the GPIO17 pad-only TX2 bench."""

    WORDS = (b"01B0", b"FF5F", b"26A4", b"00A0")

    def __init__(self) -> None:
        self.phase = "ref"
        self.refs = 0
        self.words = 0
        self.rmt_items = 0
        self.edges = 0

    def feed(self, line: bytes) -> bool:
        """Return True only for the exact complete local-only END witness."""
        if line.startswith((b"TX2_BENCH_DENIED", b"TX2_BENCH_END result=FAIL")):
            raise BridgeError("TX2_BENCH denied or failed on device")
        if self.phase == "ref":
            ref = TX2_REF.fullmatch(line)
            if ref is not None and int(ref[1]) == self.refs:
                self.refs += 1
                if self.refs == 2:
                    self.phase = "begin"
                return False
        elif self.phase == "begin":
            if TX2_BEGIN.fullmatch(line):
                self.phase = "word"
                return False
        elif self.phase == "word":
            word = TX2_WORD.fullmatch(line)
            if (word is not None and int(word[1]) == self.words and
                    word[2] == word[3] == self.WORDS[self.words] and
                    int(word[4]) == 2 and
                    not (int(word[7], 16) & 0x1C) and
                    word[8] == word[10] == word[11] == b"1" and
                    1800 <= int(word[9]) <= 3200):
                self.words += 1
                if self.words == 4:
                    self.phase = "rmt"
                return False
        elif self.phase == "rmt":
            packet = TX2_RMT.fullmatch(line)
            if packet is not None and 0 < int(packet[1]) <= 48:
                self.rmt_items = int(packet[1])
                self.phase = "decode"
                return False
        elif self.phase == "decode":
            if line == TX2_RMT_DECODE:
                self.phase = "edge"
                return False
        elif self.phase == "edge":
            edge = TX2_RMT_EDGE.fullmatch(line)
            if (edge is not None and int(edge[1]) == self.edges and
                    int(edge[3]) <= 32767 and int(edge[5]) <= 32767):
                self.edges += 1
                if self.edges == self.rmt_items:
                    self.phase = "end"
                return False
        elif self.phase == "end":
            if line == TX2_END:
                self.phase = "done"
                return True
        raise BridgeError("malformed, missing, reordered or duplicated TX2_BENCH witness")


class SerialPort(Protocol):
    def read(self, size: int = 1) -> bytes: ...

    def write(self, data: bytes) -> int: ...

    def flush(self) -> None: ...


def load_wifi_token(path: Path) -> bytes:
    """Load a provisioned 128-bit token without logging or disclosing it."""
    try:
        info = path.lstat()
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077:
            raise BridgeError("WiFi token file must be regular, private (0600), and not a symlink")
        if info.st_uid != os.getuid():
            raise BridgeError("WiFi token file ownership mismatch")
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
        with os.fdopen(fd, "rb") as stream:
            current = os.fstat(stream.fileno())
            if (not stat.S_ISREG(current.st_mode) or current.st_mode & 0o077 or
                    (current.st_dev, current.st_ino) != (info.st_dev, info.st_ino)):
                raise BridgeError("WiFi token file changed during open")
            data = stream.read(128)
    except OSError as exc:
        raise BridgeError("Cannot read secure WiFi token file") from exc
    token = data.strip(b"\r\n")
    if not TOKEN_HEX.fullmatch(token) or data not in (token, token + b"\n"):
        raise BridgeError("Invalid WiFi token file format (expected 32 hex characters)")
    return token.lower()


class AuthenticatedTcpPort:
    """Serial-like adapter for one authenticated, non-reconnecting TCP socket.

    No user command crosses the network until AUTH OK is received. Authentication
    traffic is intentionally excluded from the raw ECU evidence transcript and
    never printed. read() distinguishes a quiet socket from EOF.
    """

    def __init__(self, host: str, token: bytes, *,
                 port: int = TCP_PORT, connect_timeout: float = 4.0,
                 read_timeout: float = 0.05) -> None:
        if not host or host.strip() != host or any(
                c in host for c in ("/", "\\", ":", " ", "\n", "\r", "@")):
            raise BridgeError("Invalid WiFi hostname: supply only an IPv4 or DNS/mDNS name")
        if not TOKEN_HEX.fullmatch(token):
            raise BridgeError("Malformed WiFi credential")
        if not 1 <= port <= 65535:
            raise BridgeError("Invalid TCP port")
        try:
            conn = socket.create_connection((host, port), timeout=connect_timeout)
        except OSError as exc:
            raise BridgeError("Cannot connect to authenticated SME105 WiFi bridge") from exc
        self._socket = conn
        self.closed = False
        try:
            conn.settimeout(connect_timeout)
            conn.sendall(b"AUTH " + token + b"\n")
            response = bytearray()
            # Read a single frame strictly; never emit/log credentials or
            # treat extra bytes as an already-authorized command response.
            while not response.endswith(b"\n") and len(response) < 64:
                chunk = conn.recv(1)
                if not chunk:
                    raise BridgeError("WiFi authentication socket closed")
                response.extend(chunk)
            if bytes(response) != b"AUTH OK\n":
                raise BridgeError("WiFi bridge authentication rejected")
            conn.settimeout(read_timeout)
        except (OSError, BridgeError) as exc:
            conn.close()
            if isinstance(exc, BridgeError):
                raise
            raise BridgeError("WiFi bridge authentication failed") from exc

    def read(self, size: int = 1) -> bytes:
        if self.closed:
            raise BridgeError("WiFi bridge socket closed")
        try:
            data = self._socket.recv(size)
        except TimeoutError:
            return b""
        except OSError as exc:
            raise BridgeError("WiFi bridge connection lost") from exc
        if not data:
            raise BridgeError("WiFi bridge disconnected (no automatic reconnection)")
        return data

    def write(self, data: bytes) -> int:
        if self.closed:
            raise BridgeError("WiFi bridge socket closed")
        try:
            self._socket.sendall(data)
        except OSError as exc:
            raise BridgeError("WiFi bridge write failed; command outcome uncertain") from exc
        return len(data)

    def flush(self) -> None:
        # TCP sendall() has no userland buffered bytes to flush; it does not
        # imply that the firmware accepted or executed any vehicle command.
        pass

    def close(self) -> None:
        if not self.closed:
            self.closed = True
            self._socket.close()


@dataclass(frozen=True)
class BridgeStatus:
    fields: dict[bytes, bytes]
    de_low: bool

    def field(self, name: str) -> str | None:
        value = self.fields.get(name.encode("ascii"))
        return value.decode("ascii") if value is not None else None


def parse_status(line: bytes) -> BridgeStatus | None:
    """Require a complete, unique, explicitly identified bridge status.

    The key-value suffix permits new *informational* fields. Every required
    safety-critical field is matched against one exact accepted value.
    """
    parts = line.split(b" ")
    if not parts or parts[0] != b"STATUS":
        return None
    if len(parts) < 3 or parts[1] != b"SME105_USB_BRIDGE_V1":
        raise BridgeError("unexpected firmware STATUS identity")
    fields: dict[bytes, bytes] = {}
    for entry in parts[2:]:
        if not KEY_VALUE.fullmatch(entry):
            raise BridgeError("malformed firmware STATUS line")
        name, value = entry.split(b"=", 1)
        if name in fields:
            raise BridgeError("duplicate firmware STATUS field")
        fields[name] = value
    expected = {
        b"auto_tx": b"0",
        b"DE": b"LOW",
        b"gate4": b"1",
    }
    if any(fields.get(name) != value for name, value in expected.items()):
        raise BridgeError("firmware identity/pin/DE mismatch; vehicle TX denied")
    if (fields.get(b"stage") not in tuple(str(n).encode() for n in range(9)) or
            fields.get(b"pad_rx") not in (b"0", b"1") or
            fields.get(b"read_used") not in (b"0", b"1") or
            not fields.get(b"fault", b"").isdigit()):
        raise BridgeError("missing/invalid bridge state or fault code")
    return BridgeStatus(fields=fields, de_low=True)


class EvidenceRecorder:
    """Append verbatim USB transcript and exactly the RO bytes reported.

    The .txt is never re-encoded: it is the exact serial byte stream. The
    .bin contains only octets from validated RX events, in arrival order,
    with timestamps and optional sequence numbers retained in the transcript.
    Malformed/missing-sequence events invalidate completeness without
    deleting any USB evidence actually received.
    """

    def __init__(self, folder: Path, stamp: str | None = None) -> None:
        folder.mkdir(parents=True, exist_ok=True)
        unique = stamp or datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        self.txt_path = folder / f"{unique}-usb-bridge.txt"
        self.bin_path = folder / f"{unique}-usb-bridge.bin"
        self._txt = self.txt_path.open("xb")
        try:
            self._bin = self.bin_path.open("xb")
        except BaseException:
            self._txt.close()
            raise
        self._txt_hash = hashlib.sha256()
        self._bin_hash = hashlib.sha256()
        self._buffer = bytearray()
        self._discard_overlong_line = False
        self.closed = False
        self.usb_bytes = 0
        self.rx_bytes = 0
        self.last_seq: int | None = None
        self.uses_sequence: bool | None = None
        self.last_time_us: int | None = None
        self.fault: str | None = None

    def _fault(self, reason: str) -> None:
        if self.fault is None:
            self.fault = reason

    def feed(self, data: bytes) -> list[tuple[bytes, int]]:
        """Return complete lines with the accepted RX count at each line boundary.

        A transport read can contain an entire session, so the caller must
        not use the recorder's final count when processing an earlier EVENT.
        """
        if self.closed:
            raise BridgeError("capture already closed")
        # The transcript persists BEFORE any interpretation of framed events.
        self._txt.write(data)
        self._txt_hash.update(data)
        self.usb_bytes += len(data)
        completed: list[tuple[bytes, int]] = []
        self._buffer.extend(data)
        while True:
            end = self._buffer.find(b"\n")
            if end < 0:
                if len(self._buffer) > MAX_LINE:
                    self._fault("overlong/truncated serial event")
                    self._discard_overlong_line = True
                    self._buffer.clear()
                break
            line = bytes(self._buffer[:end + 1])
            del self._buffer[:end + 1]
            if self._discard_overlong_line:
                self._discard_overlong_line = False
                continue
            if len(line) > MAX_LINE:
                self._fault("overlong serial event")
                continue
            self._parse_rx(line.rstrip(b"\r\n"))
            completed.append((line, self.rx_bytes))
        return completed

    def _parse_rx(self, line: bytes) -> None:
        if line.startswith(b"RXB "):
            try:
                try:
                    from .rx_batch import parse_rx_batch
                except ImportError:
                    from rx_batch import parse_rx_batch
                events = parse_rx_batch(line)
            except ValueError as exc:
                self._fault(str(exc))
                return
            for timestamp, byte in events:
                self._parse_rx(f"RX t_us={timestamp} byte={byte:02X}".encode("ascii"))
            return
        if not line.startswith(b"RX "):
            return
        record = RX_RECORD.fullmatch(line)
        if record is None:
            self._fault("malformed RX record")
            return
        timestamp = int(record[1])
        if timestamp > 0xFFFFFFFF:
            self._fault("RX timestamp outside uint32")
            return
        with_sequence = record[3] is not None
        if self.uses_sequence is None:
            self.uses_sequence = with_sequence
        elif self.uses_sequence != with_sequence:
            self._fault("mixed RX event formats with/without sequence")
        if with_sequence:
            sequence = int(record[3])
            if self.last_seq is not None and sequence != self.last_seq + 1:
                self._fault("missing, duplicated or reordered RX sequence")
            self.last_seq = sequence
        if (self.last_time_us is not None and
                ((timestamp - self.last_time_us) & 0xFFFFFFFF) > 0x7FFFFFFF):
            self._fault("RX timestamps reversed")
        self.last_time_us = timestamp
        # Once any continuity error happens, retain raw USB bytes but do not
        # silently append later bytes to an apparently complete binary.
        if self.fault:
            return
        octet = bytes.fromhex(record[2].decode("ascii"))
        self._bin.write(octet)
        self._bin_hash.update(octet)
        self.rx_bytes += 1

    def close(self) -> tuple[str, str]:
        if self.closed:
            return self._txt_hash.hexdigest(), self._bin_hash.hexdigest()
        if self._buffer or self._discard_overlong_line:
            self._fault("serial transcript has unterminated final line")
        self.closed = True
        for output in (self._txt, self._bin):
            output.flush()
            os.fsync(output.fileno())
            output.close()
        return self._txt_hash.hexdigest(), self._bin_hash.hexdigest()


class BridgeClient:
    """One serial reader throughout terminal input, with a guarded writer."""

    def __init__(self, port: SerialPort, evidence: EvidenceRecorder,
                 display: Callable[[str], None] = print) -> None:
        self.port = port
        self.evidence = evidence
        self.display = display
        self._condition = threading.Condition()
        self._stopping = threading.Event()
        self._reader = threading.Thread(target=self._read_loop, daemon=True)
        self._write_lock = threading.Lock()
        self._status_generation = 0
        self._status: BridgeStatus | None = None
        self._hello_generation = 0
        self._pins_generation = 0
        self._arm_generation = 0
        self._arm_variant: str | None = None
        self._arm_deadline = 0.0
        self._stop_generation = 0
        self._end_generation = 0
        self._session_start_rx = 0
        self._session_name: str | None = None
        self._session_requested = False
        self._read_variant: str | None = None
        self._session_witness: SessionWitness | None = None
        self.last_end: dict[bytes, bytes] | None = None
        self._reader_error: str | None = None
        self._integrity_error: str | None = None
        self._di_mismatch = False
        self._pending_transmit = False
        self._hello_sent = False
        self._observe_sent = False
        self._offline_sent = False
        self._in_flight = False
        self._uncertain_tx = False
        self._verified_status = False
        self._session_ended = threading.Event()
        self._tx2_bench_attempted = False
        self._tx2_bench: Tx2BenchWitness | None = None
        self._tx2_bench_completed = False

    @property
    def fault(self) -> str | None:
        with self._condition:
            return (self._reader_error or self._integrity_error or
                    self.evidence.fault or
                    ("GPIO17 TX/DI mismatch" if self._di_mismatch else None))

    def start(self) -> None:
        self._reader.start()

    def _read_loop(self) -> None:
        try:
            while not self._stopping.is_set():
                data = self.port.read(4096)
                if not data:
                    continue
                for raw_line, rx_count_at_line in self.evidence.feed(data):
                    line = raw_line.rstrip(b"\r\n")
                    try:
                        parsed = parse_status(line)
                        if parsed is not None:
                            with self._condition:
                                self._status = parsed
                                self._verified_status = True
                                self._status_generation += 1
                                self._condition.notify_all()
                    except BridgeError as exc:
                        with self._condition:
                            self._integrity_error = str(exc)
                            self._condition.notify_all()
                    if line == HELLO_REPLY:
                        with self._condition:
                            self._hello_generation += 1
                            self._condition.notify_all()
                    elif line.startswith(b"HELLO "):
                        self._set_integrity_fault("untrusted USB HELLO identity")
                    if line == PINS_REPLY:
                        with self._condition:
                            self._pins_generation += 1
                            self._condition.notify_all()
                    elif line.startswith(b"PINS "):
                        self._set_integrity_fault("wrong bridge GPIO pin topology")
                    if line.startswith(b"EVENT session="):
                        with self._condition:
                            try:
                                if self._session_name is not None:
                                    raise BridgeError("duplicate active session header")
                                modern = self._status is not None and (self._status.field("pad_evidence") == "2" or int(self._status.field("fw") or "0") >= 24)
                                self._session_witness = SessionWitness(self._read_variant, require_versioned=modern)
                                self._session_witness.start(line)
                            except (BridgeError, ValueError) as exc:
                                if self._integrity_error is None:
                                    self._integrity_error = str(exc)
                            self._session_start_rx = rx_count_at_line
                            self._session_name = line.decode("ascii", "replace")
                            self._session_ended.clear()
                    if line.startswith(b"TX2_BENCH_"):
                        with self._condition:
                            try:
                                if self._tx2_bench is None:
                                    raise BridgeError("unsolicited TX2_BENCH witness")
                                self._tx2_bench_completed = self._tx2_bench.feed(line)
                            except BridgeError as exc:
                                if self._integrity_error is None:
                                    self._integrity_error = str(exc)
                            self._condition.notify_all()
                    if line.startswith(b"EVENT read_armed"):
                        armed = ARM_EVENT.fullmatch(line)
                        if armed is None:
                            self._set_integrity_fault("malformed firmware ARM reply")
                        else:
                            with self._condition:
                                self._arm_variant = armed[1].decode("ascii")
                                self._arm_deadline = time.monotonic() + 15.0
                                self._arm_generation += 1
                                self._condition.notify_all()
                    if line.startswith(b"TX_PAD "):
                        try:
                            if self._session_witness is None:
                                raise BridgeError("unsolicited GPIO17 pad witness")
                            self._session_witness.pad(line)
                        except BridgeError as exc:
                            self._di_mismatch = True
                            self._set_integrity_fault(str(exc) + "; no further vehicle TX")
                    if (b"DI_MISMATCH" in line or b"TX_MISMATCH" in line or
                            b"di_match=0" in line):
                        with self._condition:
                            self._di_mismatch = True
                            self._condition.notify_all()
                    if line.startswith((b"FAULT ", b"FATAL ", b"DENIED ",
                                        b"EVENT rx_lost=", b"EVENT uart_errors=")):
                        self._set_integrity_fault(
                            "firmware fault, rejection or lost UART bytes"
                        )
                    if line.startswith(b"EVENT stop="):
                        with self._condition:
                            self._stop_generation += 1
                            self._condition.notify_all()
                    if line.startswith(b"END "):
                        try:
                            if self._session_witness is None:
                                raise BridgeError("END without session start")
                            self.last_end = self._session_witness.end(line, rx_count_at_line - self._session_start_rx)
                            if int(self.last_end[b"reason"]) not in (15, 16):
                                self._set_integrity_fault("firmware END reason=" + self.last_end[b"reason"].decode() + "; not a completed read")
                        except BridgeError as exc:
                            if self._session_witness is not None:
                                self.last_end = self._session_witness.last_end
                            self._set_integrity_fault(str(exc))
                        finally:
                            with self._condition:
                                self._pending_transmit = False
                                self._session_name = None
                                self._session_requested = False
                                self._session_ended.set()
                                self._end_generation += 1
                                self._condition.notify_all()
                    self.display(raw_line.decode("utf-8", errors="backslashreplace").rstrip("\r\n"))
                if self.evidence.fault:
                    with self._condition:
                        self._integrity_error = self.evidence.fault
                        self._condition.notify_all()
        except (OSError, serial.SerialException, BridgeError) as exc:
            with self._condition:
                self._reader_error = f"serial capture failed: {exc}"
                if self._in_flight or self._pending_transmit:
                    self._uncertain_tx = True
                self._condition.notify_all()
        finally:
            with self._condition:
                self._condition.notify_all()

    def _set_integrity_fault(self, message: str) -> None:
        with self._condition:
            if self._integrity_error is None:
                self._integrity_error = message
            self._condition.notify_all()

    def _send(self, command: str) -> None:
        if command not in WIRE_COMMANDS:
            raise BridgeError("unsupported USB command")
        data = (command + "\n").encode("ascii")
        with self._write_lock:
            try:
                written = self.port.write(data)
                if written != len(data):
                    raise BridgeError("partial USB command write; TX state uncertain")
                self.port.flush()
            except (OSError, serial.SerialException, BridgeError) as exc:
                raise BridgeError(f"USB command write failed: {exc}") from exc

    def _wait_response(self, name: str, generation: int,
                       timeout: float, *, allow_fault: bool = False) -> None:
        limit = time.monotonic() + timeout
        with self._condition:
            while getattr(self, name) == generation:
                if self._reader_error or (not allow_fault and (
                        self._integrity_error or self.evidence.fault)):
                    raise BridgeError(
                        self._reader_error or self._integrity_error or
                        self.evidence.fault or "firmware response untrusted"
                    )
                remaining = limit - time.monotonic()
                if remaining <= 0:
                    raise BridgeError(f"firmware {name} response timed out")
                self._condition.wait(remaining)

    def verify_identity(self, timeout: float = 2.0) -> None:
        """A USB-only HELLO, STATUS and PINS before any vehicle command."""
        with self._condition:
            start = self._hello_generation
        self._send("HELLO")
        self._wait_response("_hello_generation", start, timeout)
        self.status(timeout)
        with self._condition:
            start = self._pins_generation
        self._send("PINS")
        self._wait_response("_pins_generation", start, timeout)
        self.display("Firmware identity, pinned GPIOs, auto-TX-off and DE LOW verified")

    def status(self, timeout: float = 2.0) -> BridgeStatus:
        with self._condition:
            generation = self._status_generation
        if self.fault:
            raise BridgeError(f"bridge already faulted: {self.fault}")
        self._send("STATUS")
        deadline = time.monotonic() + timeout
        with self._condition:
            while self._status_generation == generation:
                if self._reader_error or self._integrity_error or self.evidence.fault:
                    raise BridgeError(self.fault or "bridge invalid")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise BridgeError("firmware STATUS timeout; TX denied")
                self._condition.wait(remaining)
            assert self._status is not None
            return self._status

    def _validate_idle_for_vehicle(self, status: BridgeStatus,
                                   variant: str | None = None,
                                   *, expected_armed: str | None = None) -> None:
        if variant == "OFF":
            consumed = status.field("offline_used") != "0"
        else:
            consumed = status.field("read_used") != "0"
        armed = status.field("armed")
        if (status.field("stage") != "0" or consumed or
                status.field("fault") not in REARM_FAULTS or
                armed != (expected_armed or "NONE") or
                self._session_name is not None or self._pending_transmit):
            raise BridgeError("bridge busy, failed, or read already consumed")
        if self.fault:
            raise BridgeError(f"firmware/capture evidence fault: {self.fault}")

    def _run_tx2_bench(self) -> None:
        """Explicit local pad selftest: no ECU bus driver activation."""
        if self._tx2_bench_attempted:
            raise BridgeError("TX2_BENCH already attempted this host session")
        initial = self.status()
        self._validate_idle_for_vehicle(initial)
        if (initial.field("tx2_bench_used") != "0" or
                initial.field("tx2_bench_pass") != "0" or
                initial.field("observe_used") != "0"):
            raise BridgeError("TX2_BENCH unavailable or already used on this boot")
        self._tx2_bench_attempted = True  # a partial send must never auto-retry
        with self._condition:
            self._tx2_bench = Tx2BenchWitness()
            self._tx2_bench_completed = False
        try:
            self._send("TX2_BENCH")
            deadline = time.monotonic() + TX2_BENCH_TIMEOUT
            with self._condition:
                while not self._tx2_bench_completed:
                    if self._reader_error or self._integrity_error or self.evidence.fault:
                        raise BridgeError(self.fault or "TX2_BENCH evidence failed")
                    remaining = deadline - time.monotonic()
                    if remaining <= 0:
                        raise BridgeError("TX2_BENCH complete witness missing; no retry")
                    self._condition.wait(remaining)
            # A stale pre-bench STATUS is insufficient. status() sends a new
            # command after END and checks the reply's safe pin and boot latch.
            fresh = self.status()
            if (fresh.field("tx2_bench_used") != "1" or
                    fresh.field("tx2_bench_pass") != "1" or
                    fresh.field("stage") != "0" or
                    fresh.field("fault") != "0" or
                    fresh.field("read_used") != "0"):
                raise BridgeError("fresh STATUS lacks a successful TX2_BENCH boot latch")
        except BridgeError as exc:
            self._set_integrity_fault(f"TX2_BENCH unverified: {exc}")
            raise
        self.display("TX2_BENCH verified: 4/4 GPIO17 pad words, independent RMT "
                     "01B0, DE LOW, ecu_tx=0; fresh STATUS pass=1. "
                     "Local-only preflight; no ECU read performed.")

    def _await_arm(self, variant: str, timeout: float = 2.0) -> None:
        with self._condition:
            previous = self._arm_generation
            self._arm_variant = None
        self._send("ARM_" + variant)
        self._wait_response("_arm_generation", previous, timeout)
        if self._arm_variant != variant:
            raise BridgeError("wrong ARM variant from firmware; READ denied")

    def wait_end(self, timeout: float = 120.0) -> None:
        deadline = time.monotonic() + timeout
        with self._condition:
            while not self._session_ended.is_set():
                if self._reader_error or self._integrity_error or self.evidence.fault:
                    if self._in_flight:
                        self._uncertain_tx = True
                    raise BridgeError(f"session evidence incomplete: {self.fault}")
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    if self._in_flight:
                        self._uncertain_tx = True
                    raise BridgeError("END never arrived; no retry; evidence preserved")
                self._condition.wait(remaining)
        if self.fault:
            if self._in_flight:
                self._uncertain_tx = True
            raise BridgeError(f"session evidence incomplete: {self.fault}")
        if self._in_flight:
            try:
                end = self.last_end
                if end is None or int(end[b"reason"]) not in (15, 16):
                    raise BridgeError("terminal END did not prove a completed request")
                fresh = self.status(timeout=min(2.0, timeout))
                if (fresh.field("stage") != "0" or not fresh.de_low or
                        fresh.field("read_used") != "0" or
                        fresh.field("fault") not in REARM_FAULTS or
                        fresh.field("armed") != "NONE" or
                        (self._read_variant == "OFF" and fresh.field("offline_used") != "1") or
                        self._session_name is not None or self._pending_transmit):
                    raise BridgeError("fresh STATUS did not prove an idle rearmable bridge")
            except (BridgeError, KeyError, ValueError) as exc:
                self._uncertain_tx = True
                raise BridgeError(f"request completion remains uncertain: {exc}") from exc
            with self._condition:
                self._in_flight = False
                self._pending_transmit = False
                self._read_variant = None
                self._condition.notify_all()

    def stop(self, timeout: float = 3.0) -> None:
        if not self._verified_status:
            return
        with self._condition:
            previous = self._stop_generation
            was_active = (self._session_name is not None or
                          self._session_requested or self._pending_transmit)
        self._send("STOP")
        self._wait_response("_stop_generation", previous, timeout, allow_fault=True)
        if was_active:
            self.wait_end(timeout)

    def execute(self, command: str, authorize: Callable[[str], bool]) -> None:
        if command not in COMMANDS:
            raise BridgeError("unknown menu command")
        if command == "EXIT":
            return
        if command == "STATUS":
            status = self.status()
            self.display(f"Validated bridge stage={status.field('stage')} "
                         f"fault={status.field('fault')} "
                         f"read_used={status.field('read_used')} DE=LOW")
            return
        if command == "STOP":
            self.stop()
            self.display("STOP acknowledged by firmware (DE=LOW)")
            return
        if command == "REBOOT":
            status = self.status()
            if status.field("stage") != "0":
                raise BridgeError("bridge busy; REBOOT denied")
            self._send("REBOOT")
            self.display("REBOOT dispatched; firmware restarts only while IDLE")
            return
        if command == "TX2_BENCH":
            self._run_tx2_bench()
            return
        if command == "RMT_DUMP":
            self._send("RMT_DUMP")
            return
        if command == "DE_BENCH":
            # Drives DE with DI at idle MARK: only on a silent bus.
            if not authorize(command):
                self.display("Cancelled; no DE pulses.")
                return
            self._send("DE_BENCH")
            return
        if command == "PINS":
            with self._condition:
                start = self._pins_generation
            self._send("PINS")
            self._wait_response("_pins_generation", start, 2.0)
            self.display("PINS verified: ro16=GPIO16_UART1, de18=GPIO18_RMT2..5, di17=GPIO17_UART2_TX+PAD_RX.")
            return
        if command == "RESET_IDLE":
            self._send("RESET_IDLE")
            self.display("RESET_IDLE dispatched; rearmable read faults may clear; OFF remains locked for this boot.")
            return
        if command == "HELLO":
            with self._condition:
                start = self._hello_generation
            self._send("HELLO")
            self._wait_response("_hello_generation", start, 2.0)
            self.display("HELLO verified: bridge identity confirmed.")
            return
        if command == "OBSERVE" and self._observe_sent:
            raise BridgeError("OBSERVE already attempted this host session")
        variant = command.removeprefix("REQUEST_") if command.startswith("REQUEST_") else None
        if variant is not None:
            if self._uncertain_tx:
                raise BridgeError("request state is uncertain; reconnect before another vehicle command")
            if self._in_flight:
                raise BridgeError("request still active; wait for a witnessed END and fresh STATUS")
            if variant == "OFF" and self._offline_sent:
                raise BridgeError("OFF already attempted this host session")
        initial = self.status()
        if initial.field("stage") != "0" or self._session_name is not None:
            raise BridgeError("active bridge session; use STOP before a new command")
        if command == "LISTEN":
            self._session_requested = True
            self._session_ended.clear()
            self._send("LISTEN_9600")
            self.display("Started passive RO16 UART1 listening; raw events recorded.")
            return
        if command == "OBSERVE":
            self._validate_idle_for_vehicle(initial)
            if not authorize("OBSERVE"):
                self.display("Cancelled; no vehicle TX.")
                return
            checked = self.status()
            self._validate_idle_for_vehicle(checked)
            self._observe_sent = True
            self._pending_transmit = True
            self._session_requested = True
            self._session_ended.clear()
            self._send("OBSERVE")
            self.display("OBSERVE dispatched once. Streaming raw evidence; "
                         "no automatic retry or DTC interpretation.")
            return
        if variant is None:
            raise BridgeError(f"unsupported command: {command}")
        self._validate_idle_for_vehicle(initial, variant)
        if not authorize(command):
            self.display("Cancelled; no vehicle TX.")
            return
        checked = self.status()
        self._validate_idle_for_vehicle(checked, variant)
        self._in_flight = True
        if variant == "OFF":
            self._offline_sent = True
        try:
            self._await_arm(variant)
            if not authorize("READ_" + variant):
                self._uncertain_tx = True
                self.display("Cancelled after ARM; READ was not sent. Request state is uncertain; reconnect before another vehicle command.")
                return
            checked = self.status()
            self._validate_idle_for_vehicle(checked, variant, expected_armed=variant)
            if (self._arm_variant != variant or
                    time.monotonic() >= self._arm_deadline - 1.0):
                raise BridgeError("ARM timed out or changed; READ denied")
            wire = "READ_" + variant
            self._read_variant = variant
            self._session_witness = None
            self.last_end = None
            self._pending_transmit = True
            self._session_requested = True
            self._session_ended.clear()
            self._send(wire)
        except BridgeError:
            self._uncertain_tx = True
            raise
        self.display(f"{wire} dispatched once. Streaming raw evidence; "
                     "no automatic retry or DTC interpretation.")

    def close(self) -> tuple[str, str]:
        self._stopping.set()
        if self._reader.ident is not None:
            self._reader.join(timeout=1.0)
        if self._reader.is_alive():
            raise BridgeError("serial reader did not stop; capture still active")
        return self.evidence.close()


def confirm_vehicle(command: str, user_input: Callable[[str], str] = input,
                    display: Callable[[str], None] = print) -> bool:
    operations = {
        "KOER": ("Runs the 253E KOER self-test.", "Engine RUNNING, at operating temperature; vehicle safely stationary, transmission in neutral."),
        "KOEO": ("Runs the 253E KOEO self-test.", "Key ON, engine OFF."),
        "A4": ("Reads stored codes with the 26A4 candidate.", "Key ON, engine OFF."),
        "0E": ("Reads stored codes with the 260E candidate.", "Key ON, engine OFF."),
        "CLR": ("Sends 0291 to erase stored trouble codes.", "Key ON, engine OFF."),
        "ECU_STATUS": ("Sends the 0381 ECU-status candidate.", "Key ON, engine OFF."),
        "PIDMAP": ("Sends the 005E PID-map candidate.", "Key ON, engine OFF."),
        "DMRMAP": ("Sends the 242E DMR-map candidate.", "Key ON, engine OFF."),
        "DMR": ("Sends the 22C6 DMR-values candidate.", "Key ON, engine OFF."),
        "BOTH": ("Sends the 271E combined PID/DMR candidate.", "Key ON, engine OFF."),
        "LIVE": ("Starts the fixed 21F6 live-data request for set 1.", "Key ON; engine OFF or Running."),
        "LIVE2": ("Starts the 21F6 live-data request for set 2.", "Key ON; engine OFF or Running."),
        "LIVE3": ("Starts the 21F6 live-data request for set 3.", "Key ON; engine OFF or Running."),
        "ALL": ("Starts the 21F6 all-live-data request.", "Key ON; engine OFF or Running."),
        "OFF": ("Sends 80CE / 7F20 to end diagnostic mode and return the bus to the ECU; one-shot per bridge boot.", "Key ON."),
    }
    stage, separator, variant = command.partition("_")
    operation_info = operations.get(variant) if separator and stage in {"REQUEST", "READ"} else None
    if command == "DE_BENCH":
        display("Operation: local DE_BENCH mark-only timing check. Vehicle transmission: No.")
        display("Requirements: silent bench only. Safety: keep the adapter disconnected from the vehicle bus.")
    elif command == "OBSERVE":
        display("Operation: active EchoID/GoCART observation handshake. Operating state: vehicle-specific safe bench/vehicle setup required.")
        display("Vehicle transmission: Yes. Safety: one separately approved attempt; no automatic retry; transmit mismatch remains unresolved.")
    elif operation_info and stage == "REQUEST":
        operation, state = operation_info
        display(f"Operation: {operation}")
        display(f"Operating state: {state}")
        display("Vehicle transmission: Yes.")
        display("Safety: park securely, select neutral, apply the parking brake, and keep clear of moving parts. The V5 GPIO17 DI mismatch remains unresolved. Each ARM and READ needs separate approval; no automatic retry. CLR erases codes; OFF ends diagnostic communication.")
    elif operation_info and stage == "READ":
        _, state = operation_info
        display(f"Operation: Final authorization to transmit {command} to the ECU.")
        display(f"Operating state: {state}")
        display("Vehicle transmission: Yes. Approving this sends the diagnostic read request to the vehicle bus.")
        display("Safety: park securely, select neutral, apply the parking brake, and keep clear of moving parts. The V5 GPIO17 DI mismatch remains unresolved. No automatic retry. CLR erases codes; OFF ends diagnostic communication.")
    else:
        display(f"Operation: {command}. Vehicle transmission: No unless the named bridge command explicitly starts a vehicle request.")
    return user_input(f"Type SEND {command} to authorize exactly one vehicle command: ").strip() == f"SEND {command}"


def menu(display: Callable[[str], None] = print) -> None:
    display("Commands: STATUS | PINS | TX2_BENCH | LISTEN | HELLO | OBSERVE | "
            "REQUEST_A4 | REQUEST_0E | REQUEST_KOEO | REQUEST_KOER | REQUEST_LIVE | "
            "REQUEST_LIVE2 | REQUEST_LIVE3 | REQUEST_ALL | REQUEST_CLR | "
            "REQUEST_OFF | REQUEST_ECU_STATUS | REQUEST_PIDMAP | REQUEST_DMRMAP | "
            "REQUEST_DMR | REQUEST_DMR_REG | REQUEST_DMR_RAM0 | REQUEST_DMR_RAM1 | "
            "REQUEST_DMR_RAM2 | REQUEST_DMR_RAM3 | REQUEST_PID_SCAN_1 | REQUEST_PID_SCAN_2 | "
            "REQUEST_PID_SCAN_3 | REQUEST_PID_SCAN_4 | REQUEST_PID_SCAN_5 | REQUEST_PID_SCAN_NEW | REQUEST_BOTH | "
            "REQUEST_PIDMAP_ALT | REQUEST_PIDMAP_23 | REQUEST_PIDMAP_TX | REQUEST_PID_VALUES | "
            "REQUEST_DMRMAP_TX | REQUEST_MEM | REQUEST_MEM_OFF0 | REQUEST_MEM_SINGLE | REQUEST_MEM_PARITY | "
            "REQUEST_KOEO_ALT | REQUEST_CLEAR_A1 | REQUEST_CLEAR_F4 | REQUEST_CHANGE_BAUD | "
            "REQUEST_STOP_PID_FLOW | RMT_DUMP | DE_BENCH | STOP | RESET_IDLE | REBOOT | EXIT")
    display("TX2_BENCH is local GPIO17 pad/RMT preflight with DE LOW. "
            "LISTEN is RX-only. OBSERVE uses active 2400-baud handshake; "
            "REQUEST needs ARM and a separately approved READ.")


def main(argv: list[str] | None = None,
         input_fn: Callable[[str], str] = input,
         display: Callable[[str], None] = print) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default="/dev/ttyUSB0")
    parser.add_argument("--host", help="WiFi bridge hostname/IP (for example sme105-bridge.local)")
    parser.add_argument("--token-file", type=Path, default=DEFAULT_TOKEN_FILE,
                        help="private 0600 file containing the 128-bit WiFi token")
    parser.add_argument("--tcp-port", type=int, default=TCP_PORT,
                        help=argparse.SUPPRESS)
    parser.add_argument("--startup-seconds", type=float, default=1.5,
                        help="settle ESP32 USB reset before accepting protocol records")
    parser.add_argument("--output-dir", type=Path,
                        default=ROOT / "captures" / "SME105_97AB")
    parser.add_argument("--command", choices=COMMANDS,
                        help="one command then exit; car TX still requires typed confirmation")
    parser.add_argument("--seconds", type=float, default=120.0,
                        help="maximum wait for END after one-off LISTEN/HELLO/REQUEST")
    args = parser.parse_args(argv)
    if args.seconds < 0 or args.seconds > 86400:
        parser.error("--seconds must be in [0, 86400]")
    if not 0 <= args.startup_seconds <= 10:
        parser.error("--startup-seconds must be in [0, 10]")
    evidence = EvidenceRecorder(args.output_dir)
    display(f"Transcript: {evidence.txt_path}")
    display(f"Raw RX octets: {evidence.bin_path}")
    client: BridgeClient | None = None
    port: SerialPort | None = None
    exit_code = 0
    try:
        if args.host:
            token = load_wifi_token(args.token_file.expanduser())
            port = AuthenticatedTcpPort(args.host, token, port=args.tcp_port)
        else:
            port = serial.Serial(args.port, BAUD, timeout=0.05,
                                 write_timeout=0.8, dsrdtr=False, rtscts=False)
            port.dtr = False
            port.rts = False
            # Opening CP210x USB can reset the device; discard only ROM boot
            # chatter before the first diagnostic operation. WiFi has no reset.
            if args.startup_seconds:
                time.sleep(args.startup_seconds)
                port.reset_input_buffer()
        client = BridgeClient(port, evidence, display=display)
        client.start()
        # USB HELLO does not communicate with the ECU. Confirm the exact
        # firmware version, pins and DE state before accepting menu input.
        client.verify_identity()
        if args.command is not None:
            if args.command in CAR_TRANSMIT:
                client.execute(args.command,
                               lambda action: confirm_vehicle(action, input_fn, display))
            elif args.command != "STATUS":
                client.execute(args.command, lambda _: False)
            if args.command in CAR_TRANSMIT | {"LISTEN"} and (
                    client._session_requested or client._pending_transmit or
                    client._session_name is not None):
                client.wait_end(args.seconds)
        else:
            menu(display)
            while True:
                try:
                    command = input_fn("bridge> ").strip().upper()
                except EOFError:
                    break
                if command == "EXIT":
                    break
                if command not in COMMANDS:
                    display("Unrecognized command. " + ", ".join(COMMANDS))
                    continue
                try:
                    client.execute(command, lambda action: confirm_vehicle(
                        action, input_fn, display))
                except BridgeError as exc:
                    display(f"DENIED: {exc}")
                if client.fault:
                    display(f"CAPTURE/BRIDGE FAULT: {client.fault}. "
                            "Vehicle commands disabled; evidence preserved.")
    except (BridgeError, serial.SerialException, OSError, KeyboardInterrupt) as exc:
        display(f"STOP: {exc}")
        exit_code = 2
    finally:
        try:
            if client is None:
                txt_sha, bin_sha = evidence.close()
            else:
                if client._verified_status:
                    try:
                        client.stop()
                    except BridgeError as exc:
                        display(f"STOP confirmation unavailable: {exc}")
                        exit_code = 3
                txt_sha, bin_sha = client.close()
            display(f"USB raw transcript: {evidence.txt_path} SHA256={txt_sha}")
            display(f"UART1 received binary: {evidence.bin_path} "
                    f"bytes={evidence.rx_bytes} SHA256={bin_sha}")
            if evidence.fault or (client is not None and client.fault):
                display(f"INCOMPLETE/UNTRUSTED capture: "
                        f"{evidence.fault or client.fault}; do not interpret as DTC.")
                exit_code = 3
        except (OSError, BridgeError) as exc:
            display(f"ERROR closing evidence: {exc}")
            exit_code = 2
        finally:
            if port is not None:
                try:
                    port.close()
                except (OSError, serial.SerialException, BridgeError) as exc:
                    display(f"Bridge close error: {exc}")
                    exit_code = 2
    return exit_code


if __name__ == "__main__":
    raise SystemExit(main())
