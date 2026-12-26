import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createController } from "../js/controller.js";
import { createReplay } from "../js/mock-transport.js";
import { EXPECTED_HELLO, EXPECTED_PINS, TIMEOUTS } from "../js/protocol.js";
import { RETAINED_HOLD_MARGIN_MS, RETAINED_HOLD_RETRY_CAP } from "../js/controller.js";
import { STR } from "../js/strings.js";
import * as ble from "../js/ble.js";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const demo = (name) => readFileSync(path.join(repo, "app/demo", name), "utf8");

function harness() {
  const sent = [];
  let now = 1_000;
  const controller = createController({
    now: () => now,
    send: (command) => sent.push(command),
  });
  return {
    controller,
    sent,
    advance(ms) { now += ms; },
  };
}

function identify(controller, { pass = "0", de = "LOW", stage = "0", auto = "0", gate = "1", fw = "27" } = {}) {
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  controller.handleLine(`STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=${stage} DE=${de} auto_tx=${auto} gate4=${gate} tx2_bench_pass=${pass} tx2_bench_used=${pass} fault=0 fw=${fw}`);
}

test("BLE authorization is cleared on reconnect and restored by a valid fw v31 identity handshake", () => {
  const { controller, sent } = harness();
  identify(controller);
  controller.onDisconnected();
  controller.onConnected("SME105-DCL");
  assert.equal(controller.state.identity.auth, "");
  assert.equal(controller.state.transportStatus, "authenticating");
  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0 fw=32");
  assert.equal(controller.state.identity.auth, "OK");
  assert.equal(controller.state.transportStatus, "connected");
  assert.equal(controller.requestVehicle("LIVE").ok, true);
  assert.equal(sent.some(command => command.startsWith("ARM_")), false);
});

test("AUTH OK advances transport state in either notification ordering", () => {
  const afterConnect = harness();
  afterConnect.controller.onConnected("SME105-DCL", "ble");
  assert.equal(afterConnect.controller.state.transportStatus, "authenticating");
  afterConnect.controller.handleLine("AUTH OK transport=BLE");
  assert.equal(afterConnect.controller.state.transportStatus, "connected");

  const sent = [];
  let synchronous;
  synchronous = createController({
    send(command) {
      sent.push(command);
      if (command === "HELLO") synchronous.handleLine("AUTH OK transport=BLE");
    },
  });
  synchronous.onConnected("SME105-DCL", "ble");
  assert.deepEqual(sent, ["HELLO"]);
  assert.equal(synchronous.state.identity.auth, "OK");
  assert.equal(synchronous.state.transportStatus, "connected");
});

test("a dropped first BLE identity reply is retried and the verified fw v31 handshake completes", () => {
  const { controller, sent, advance } = harness();
  controller.onConnected("SME105-DCL", "ble");
  assert.deepEqual(sent, ["HELLO"]);

  // If the first notification was lost while CCCD subscription settled, retry
  // the idempotent identity request once instead of leaving the pill pending.
  advance(1500);
  assert.equal(controller.tick(), true);
  assert.deepEqual(sent, ["HELLO", "HELLO"]);
  assert.equal(controller.state.phase, "identify_hello");

  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW fault=0 fw=32");
  assert.equal(controller.state.identity.auth, "OK");
  assert.equal(controller.state.transportStatus, "connected");
  assert.equal(controller.state.phase, "idle");
});

test("dropped BLE PINS and STATUS replies retry only the current identity request", () => {
  for (const dropped of ["PINS", "STATUS"]) {
    const { controller, sent, advance } = harness();
    controller.onConnected("SME105-DCL", "ble");
    controller.handleLine(EXPECTED_HELLO);
    if (dropped === "STATUS") controller.handleLine(EXPECTED_PINS);
    assert.equal(sent.at(-1), dropped);

    advance(1500);
    assert.equal(controller.tick(), true);
    assert.equal(sent.at(-1), dropped);
    if (dropped === "PINS") controller.handleLine(EXPECTED_PINS);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW fault=0 fw=32");
    assert.equal(controller.state.identity.auth, "OK");
    assert.equal(controller.state.transportStatus, "connected");
    assert.equal(controller.state.phase, "idle");
  }
});

test("BLE identity retry exhaustion moves to disconnected without falsely authenticating", () => {
  const { controller, sent, advance } = harness();
  controller.onConnected("SME105-DCL", "ble");
  controller.handleLine("AUTH OK transport=BLE");
  advance(1500);
  assert.equal(controller.tick(), true);
  assert.equal(sent.at(-1), "HELLO");
  advance(TIMEOUTS.identify);
  assert.equal(controller.tick(), true);
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.link, "disconnected");
  assert.equal(controller.state.transportStatus, "disconnected");
  assert.equal(controller.state.identity.auth, "");
  assert.match(controller.state.message, /Tap Connect to try again/);
});

test("BLE identity fallback requires matching HELLO, PINS, and STATUS and never overrides denial", () => {
  const incomplete = harness();
  incomplete.controller.onConnected("SME105-DCL", "ble");
  incomplete.controller.handleLine("HELLO OTHER_BRIDGE protocol=1");
  incomplete.controller.handleLine("PINS unexpected mapping");
  incomplete.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW fault=0 fw=32");
  assert.notEqual(incomplete.controller.state.identity.auth, "OK");

  const olderFirmware = harness();
  olderFirmware.controller.onConnected("SME105-DCL", "ble");
  olderFirmware.controller.handleLine(EXPECTED_HELLO);
  olderFirmware.controller.handleLine(EXPECTED_PINS);
  olderFirmware.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW fault=0 fw=30");
  assert.notEqual(olderFirmware.controller.state.identity.auth, "OK");

  for (const denied of ["DENIED auth", "DENIED remote_busy"]) {
    const h = harness();
    h.controller.onConnected("SME105-DCL", "ble");
    if (denied === "DENIED auth") {
      h.controller.handleLine(denied);
    } else {
      h.controller.handleLine(EXPECTED_HELLO);
      h.controller.handleLine(EXPECTED_PINS);
      h.controller.handleLine(denied);
    }
    assert.equal(h.controller.state.link, "denied", denied);
    assert.equal(h.controller.state.transportStatus, "denied", denied);
    assert.equal(h.controller.state.identity.auth, "DENIED", denied);
    h.controller.handleLine(EXPECTED_HELLO);
    h.controller.handleLine(EXPECTED_PINS);
    h.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW fault=0 fw=32");
    assert.equal(h.controller.state.identity.auth, "DENIED", denied);
    assert.equal(h.controller.state.link, "denied", denied);
  }
});

test("reboot write timeout and link drop are expected; ordinary write failures remain errors", () => {
  const h = harness();
  identify(h.controller, { pass: "1" });
  assert.equal(h.controller.requestReboot().ok, true);
  h.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE fw=32");
  assert.equal(h.controller.state.phase, "reboot");

  let outcome = h.controller.transportDisconnectOutcome("Bluetooth transport failed: Write timeout.");
  assert.deepEqual(outcome, {
    expectedRestart: true,
    message: "Bridge restarting — reconnect once it is back.",
  });
  h.controller.onDisconnected();
  assert.equal(h.controller.state.phase, "idle");
  assert.equal(h.controller.state.link, "disconnected");
  assert.equal(h.controller.state.message, outcome.message);
  outcome = h.controller.transportDisconnectOutcome("Bluetooth transport failed: Write timeout.");
  assert.equal(outcome.expectedRestart, true, "a later write rejection after the link-drop callback stays benign");
  assert.equal(outcome.message, "Bridge restarting — reconnect once it is back.");

  const ordinary = harness();
  ordinary.controller.onConnected("SME105-DCL", "ble");
  const failure = "Bluetooth transport failed: Write timeout.";
  outcome = ordinary.controller.transportDisconnectOutcome(failure);
  assert.deepEqual(outcome, { expectedRestart: false, message: failure });
});

test("an idle bridge with its read latch set is not rearmed", () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });
  assert.equal(controller.requestVehicle("LIVE").ok, true);
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=19 out_overflow=0 transport_lost=0 usb_skipped=0");
  assert.equal(controller.state.lastSession.verdict.status, "BRIDGE_READ_ALREADY_USED");
  assert.equal(controller.state.message, STR.rxSilenceLatched);
  assert.equal(controller.state.restartOffer, true);
  assert.equal(sent.some(command => command.startsWith("ARM_") || command.startsWith("READ_")), false);
});

test("a host-stop latch keeps the generic read-lock message", () => {
  const { controller } = harness();
  identify(controller, { pass: "1" });
  controller.requestVehicle("LIVE");
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=15 out_overflow=0 transport_lost=0 usb_skipped=0");
  assert.equal(controller.state.lastSession.verdict.status, "BRIDGE_READ_ALREADY_USED");
  assert.match(controller.state.message, /locked after a previous read/);
  assert.equal(controller.state.restartOffer, false);
});

const retainedStatus = (retained) =>
  `STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 session_retained=${retained} fault=0 fw=30 out_overflow=0 transport_lost=0 usb_skipped=0`;

function finishIdentify(controller, retained = "0") {
  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  controller.handleLine(retainedStatus(retained));
}

test("identify surfaces DENIED immediately and a retained session offers Stop", () => {
  const { controller, sent, advance } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK retained=1 transport=BLE");
  assert.equal(controller.state.identity.auth, "OK");
  assert.equal(controller.state.phase, "identify_hello");
  controller.handleLine("DENIED recovering");
  assert.equal(controller.state.phase, "retained_hold");
  assert.equal(controller.state.message, STR.retainedLiveSession);
  assert.equal(controller.state.deadline, 1000 + 30_000 + RETAINED_HOLD_MARGIN_MS);
  advance(TIMEOUTS.identify + 1);
  controller.tick();
  assert.notEqual(controller.state.message, "Bridge did not answer");
  assert.equal(controller.state.phase, "retained_hold");
  assert.equal(controller.state.op, null);
  controller.requestStop();
  assert.equal(sent.at(-1), "STOP");
  assert.equal(controller.state.phase, "stopping");
  assert.equal(controller.state.op, null);
  controller.handleLine("EVENT stop=accepted DE=LOW");
  assert.equal(controller.state.phase, "identify_hello");
  assert.equal(sent.at(-1), "HELLO");
  assert.equal(controller.state.identity.helloOk, null);
  finishIdentify(controller, "0");
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.identity.helloOk, true);
  assert.equal(controller.state.identity.pinsOk, true);
  assert.equal(controller.requestVehicle("0E").ok, true);
});

test("identify reports a retained live session from STATUS when this app has no session", () => {
  const { controller, sent } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine(EXPECTED_HELLO);
  controller.handleLine(EXPECTED_PINS);
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 session_retained=1 fault=0 fw=30");
  assert.equal(controller.state.phase, "retained_hold");
  assert.equal(controller.state.message, STR.retainedLiveSession);
  assert.equal(controller.state.op, null);
  controller.requestStop();
  assert.equal(sent.at(-1), "STOP");
});

test("a retained hold re-identifies after the bridge retention window", () => {
  const { controller, sent, advance } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine("DENIED recovering");
  const before = sent.length;
  advance(30_000 + RETAINED_HOLD_MARGIN_MS + 1);
  controller.tick();
  assert.equal(controller.state.phase, "identify_hello");
  assert.equal(sent.at(-1), "HELLO");
  assert.equal(controller.state.identity.helloOk, null);
  assert.ok(sent.length > before);
  finishIdentify(controller, "0");
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.identity.helloOk, true);
  assert.equal(controller.state.identity.pinsOk, true);
  assert.equal(controller.state.message, "Bridge idle");
});

test("a retained hold gives up after the retry cap", () => {
  const { controller, sent, advance } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine("DENIED recovering");
  for (let attempt = 1; attempt <= RETAINED_HOLD_RETRY_CAP; attempt += 1) {
    advance(30_000 + RETAINED_HOLD_MARGIN_MS + 1);
    controller.tick();
    assert.equal(controller.state.phase, "identify_hello", `attempt ${attempt}`);
    assert.equal(sent.at(-1), "HELLO");
    finishIdentify(controller, "1");
    if (attempt < RETAINED_HOLD_RETRY_CAP) {
      assert.equal(controller.state.phase, "retained_hold", `attempt ${attempt}`);
      assert.equal(controller.state.deadline, 1000 + attempt * (30_000 + RETAINED_HOLD_MARGIN_MS + 1) + 30_000 + RETAINED_HOLD_MARGIN_MS);
    }
  }
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.message, STR.retainedLiveSessionStuck);
  assert.equal(controller.state.identity.helloOk, null);
  assert.equal(controller.state.identity.pinsOk, null);
  assert.equal(controller.requestVehicle("0E").ok, false);
  controller.onDisconnected();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine("DENIED recovering");
  assert.equal(controller.state.phase, "retained_hold");
  controller.onDisconnected();
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.link, "disconnected");
  assert.equal(controller.state.deadline, null);
  assert.equal(controller.state.identity.helloOk, null);
});

test("other identify denials do not wait for the hello timeout", () => {
  const { controller, advance } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("DENIED busy_or_unready");
  assert.equal(controller.state.phase, "idle");
  assert.match(controller.state.message, /busy_or_unready/);
  advance(TIMEOUTS.identify + 1);
  controller.tick();
  assert.match(controller.state.message, /busy_or_unready/);
  assert.equal(controller.state.identity.helloOk, null);
  assert.equal(controller.state.identity.pinsOk, null);
});

test("a denial after HELLO or PINS clears the unverified identity", () => {
  const { controller } = harness();
  controller.onConnected("SME105-DCL");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine(EXPECTED_HELLO);
  assert.equal(controller.state.identity.helloOk, true);
  assert.equal(controller.state.phase, "identify_pins");
  controller.handleLine("DENIED busy_or_unready");
  assert.equal(controller.state.phase, "idle");
  assert.equal(controller.state.link, "denied");
  assert.equal(controller.state.transportStatus, "denied");
  assert.equal(controller.state.identity.helloOk, null);
  assert.equal(controller.state.identity.pinsOk, null);
  controller.handleLine(retainedStatus("0"));
  assert.equal(controller.requestVehicle("0E").ok, false);

  const later = harness();
  later.controller.onConnected("SME105-DCL");
  later.controller.handleLine("AUTH OK transport=BLE");
  later.controller.handleLine(EXPECTED_HELLO);
  later.controller.handleLine(EXPECTED_PINS);
  assert.equal(later.controller.state.identity.pinsOk, true);
  assert.equal(later.controller.state.phase, "identify_status");
  later.controller.handleLine("DENIED remote_busy");
  assert.equal(later.controller.state.phase, "idle");
  assert.equal(later.controller.state.link, "denied");
  assert.equal(later.controller.state.transportStatus, "denied");
  assert.equal(later.controller.state.identity.helloOk, null);
  assert.equal(later.controller.state.identity.pinsOk, null);
  later.controller.handleLine(retainedStatus("0"));
  assert.equal(later.controller.requestVehicle("0E").ok, false);
});

test("completed requests can arm sequentially while the bridge reports read_used=0", () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });

  for (const variant of ["LIVE", "0E"]) {
    assert.equal(controller.requestVehicle(variant).ok, true, variant);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0 out_overflow=0 transport_lost=0 usb_skipped=0 fw=27 pad_evidence=2");
    controller.handleLine(`EVENT read_armed variant=${variant} valid_ms=15000 no_tx_yet=1`);
    controller.handleLine("EVENT session=READ_CANDIDATE");
    controller.handleLine("END reason=16 ro_bytes=0 ro_lost=0 uart_errors=0 pad_verified=4 words_started=4 DE=LOW");
    assert.equal(controller.state.phase, "idle", variant);
  }

  assert.deepEqual(sent.filter(command => command.startsWith("ARM_") || command.startsWith("READ_")), [
    "ARM_LIVE", "READ_LIVE", "ARM_0E", "READ_0E",
  ]);
});

test("used latch with transport loss is not called a clean read lock or armed", () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });
  controller.requestVehicle("LIVE");
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=19 out_overflow=1 transport_lost=0 usb_skipped=0");
  assert.equal(controller.state.lastSession.verdict.status, "INCOMPLETE");
  assert.equal(sent.some(command => command.startsWith("ARM_")), false);
});

test("repeated fault while stopping sends STOP only once", () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });
  controller.requestVehicle("LIVE");
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0");
  controller.handleLine("EVENT read_armed variant=LIVE valid_ms=15000 no_tx_yet=1");
  controller.handleLine("EVENT session=READ_CANDIDATE epoch=2 boot_id=77");
  controller.handleLine("FAULT reason=19 cause=RX_SILENCE no_auto_retry=1 DE=LOW");
  controller.requestStop();
  controller.handleLine("FAULT reason=19 cause=RX_SILENCE no_auto_retry=1 DE=LOW");
  assert.equal(sent.filter(command => command === "STOP").length, 1);
  assert.notEqual(controller.state.op.operatorStop, true);
});

test("ble module imports without a browser", () => {
  assert.equal(typeof ble.BleTransport, "function");
  assert.equal(ble.bluetoothAvailable(), false);
});

test("demo transcript answers HELLO, PINS and a stored-code read", () => {
  const replay = createReplay(demo("read-0e.txt"));
  assert.equal(replay.respond("HELLO")[0], EXPECTED_HELLO);
  assert.equal(replay.respond("PINS")[0], EXPECTED_PINS);
  const { controller, sent } = harness();
  controller.onConnected("demo"); controller.handleLine("AUTH OK transport=BLE");
  for (const line of replay.respond("HELLO")) controller.handleLine(line);
  for (const line of replay.respond("PINS")) controller.handleLine(line);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  assert.equal(controller.state.identity.helloOk, true);
  assert.equal(controller.state.identity.pinsOk, true);
  assert.equal(controller.requestVehicle("0E").ok, true);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  for (const line of replay.respond("TX2_BENCH")) controller.handleLine(line);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  for (const line of replay.respond("ARM_0E")) controller.handleLine(line);
  for (const line of replay.respond("READ_0E")) controller.handleLine(line);
  assert.ok(sent.includes("TX2_BENCH"));
  assert.ok(sent.includes("ARM_0E"));
  assert.ok(sent.includes("READ_0E"));
  assert.equal(controller.state.trust, "valid");
  assert.deepEqual(controller.state.lastSession.codes.map((entry) => entry.code), ["122", "113", "214", "157", "452"]);
  assert.equal(controller.state.rom.low, 0xad);
  assert.equal(controller.state.rom.high, 0x38);
});

test("KOEO demo replay keeps code 113 and the firmware block count", () => {
  const replay = createReplay(demo("koeo.txt"));
  const { controller } = harness();
  controller.onConnected("demo"); controller.handleLine("AUTH OK transport=BLE");
  for (const line of replay.respond("HELLO")) controller.handleLine(line);
  for (const line of replay.respond("PINS")) controller.handleLine(line);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  assert.equal(controller.requestVehicle("KOEO").ok, true);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  for (const line of replay.respond("TX2_BENCH")) controller.handleLine(line);
  for (const line of replay.respond("STATUS")) controller.handleLine(line);
  for (const line of replay.respond("ARM_KOEO")) controller.handleLine(line);
  for (const line of replay.respond("READ_KOEO")) controller.handleLine(line);
  const result = controller.state.lastSession;
  assert.equal(result.verdict.valid, true);
  assert.deepEqual(result.codes.map((entry) => entry.code), ["113"]);
  assert.equal(result.codes[0].source, "KOEO");
  assert.equal(result.requestedMode, 0x25);
  assert.equal(result.codes[0].mode, 0x25);
  assert.equal(result.codes[0].rawBytes.length, 2);
  assert.ok(Number.isFinite(result.codes[0].rxTimeUs));
  assert.equal(result.bridgeBlocks, 89);
  assert.equal(result.frame7First, 0xac);
  assert.equal(result.frame7Last, 0xec);
  assert.equal(result.selfTestComplete, true);
});

test("unsafe status, denial, timeout and disconnect do not produce a trusted read", () => {
  const unsafe = harness();
  identify(unsafe.controller, { de: "HIGH" });
  assert.equal(unsafe.controller.requestVehicle("0E").ok, true);
  unsafe.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=HIGH auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0");
  assert.equal(unsafe.sent.includes("ARM_0E"), false);
  assert.equal(unsafe.controller.state.trust, "untrusted");

  const denied = harness();
  identify(denied.controller, { pass: "1" });
  denied.controller.requestVehicle("0E");
  denied.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0");
  assert.equal(denied.sent.at(-1), "ARM_0E");
  denied.controller.handleLine("DENIED arm_required_or_consumed");
  assert.equal(denied.sent.includes("READ_0E"), false);
  assert.equal(denied.controller.state.lastSession.verdict.valid, false);

  const timed = harness();
  identify(timed.controller, { pass: "1" });
  timed.controller.requestVehicle("KOEO");
  timed.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0");
  timed.controller.handleLine("EVENT read_armed variant=KOEO valid_ms=15000 no_tx_yet=1");
  assert.equal(timed.sent.at(-1), "READ_KOEO");
  timed.advance(TIMEOUTS.KOEO + 1);
  timed.controller.tick();
  assert.equal(timed.sent.at(-1), "STOP");
  timed.controller.handleLine("EVENT stop=accepted DE=LOW");
  assert.equal(timed.controller.state.lastSession.verdict.status, "INCOMPLETE");
  assert.equal(timed.controller.state.trust, "untrusted");

  const dropped = harness();
  identify(dropped.controller, { pass: "1" });
  dropped.controller.requestVehicle("OFF");
  dropped.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0");
  dropped.controller.handleLine("EVENT read_armed variant=OFF valid_ms=15000 no_tx_yet=1");
  dropped.controller.onDisconnected();
  assert.equal(dropped.controller.state.link, "disconnected");
  assert.equal(dropped.controller.state.lastSession.verdict.status, "FAILED");
});

test("an already-passed bench is not repeated before ARM", () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });
  controller.requestVehicle("A4");
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fault=0");
  assert.equal(sent.includes("TX2_BENCH"), false);
  assert.equal(sent.at(-1), "ARM_A4");
  controller.handleLine("EVENT read_armed variant=A4 valid_ms=15000 no_tx_yet=1");
  assert.equal(sent.at(-1), "READ_A4");
  assert.deepEqual(sent.filter((command) => command.startsWith("ARM_") || command.startsWith("READ_")), ["ARM_A4", "READ_A4"]);
});

test("start failures preserve mismatched counters and never retry", () => {
  for (const reason of [3, 4, 19]) {
    const { controller, sent } = harness();
    identify(controller, { pass: "1" });
    controller.requestVehicle("LIVE");
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0");
    controller.handleLine("EVENT read_armed variant=LIVE valid_ms=15000 no_tx_yet=1");
    controller.handleLine("EVENT session=READ_CANDIDATE epoch=2 boot_id=77");
    controller.handleLine("EVENT ack=candidate_11_echo_plus_01 source=UNVERIFIED");
    controller.handleLine(`FAULT reason=${reason} cause=RX_SILENCE DE=LOW`);
    controller.handleLine(`END reason=${reason} ro_bytes=93380 ro_lost=0 uart_errors=0 DE=LOW`);
    assert.equal(controller.state.lastSession.outcome, "NOT_STARTED_ECU_NO_RESPONSE");
    assert.match(controller.state.lastSession.verdict.reasons.join(" "), /RX lines 0 != ro_bytes 93380/);
    assert.equal(sent.filter(x => x === "READ_LIVE").length, 1);
    assert.equal(sent.filter(x => x === "ARM_LIVE").length, 1);
    assert.equal(sent.filter(x => x === "STOP").length, 1);
  }
});

test("busy or hardware-faulted bridges are not described as a clean read lock", () => {
  for (const [stage, fault] of [["2", "19"], ["0", "17"], ["0", "11"]]) {
    const { controller, sent } = harness(); identify(controller, { pass: "1" });
    controller.requestVehicle("LIVE");
    controller.handleLine(`STATUS SME105_USB_BRIDGE_V1 stage=${stage} DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=${fault} out_overflow=0 transport_lost=0 usb_skipped=0`);
    assert.notEqual(controller.state.lastSession.verdict.status, "BRIDGE_READ_ALREADY_USED");
    assert.equal(sent.some(x => x.startsWith("ARM_")), false);
  }
});

test("operator reboot requires a fresh safe STATUS and never clears a latch automatically", () => {
  for (const condition of ['safe','busy','de','transport','armed','missing']) {
    const {controller,sent}=harness();identify(controller,{pass:'1'});
    assert.equal(controller.requestReboot().ok,true);
    assert.equal(sent.at(-1),'STATUS');
    assert.equal(sent.includes('REBOOT'),false);
    if(condition==='missing')continue;
    let status='STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=19 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=0';
    if(condition==='busy')status=status.replace('stage=0','stage=2');
    if(condition==='de')status=status.replace('DE=LOW','DE=HIGH');
    if(condition==='transport')status=status.replace('transport_lost=0','transport_lost=1');
    if(condition==='armed')status=status.replace('armed=NONE','armed=LIVE');
    controller.handleLine(status);controller.handleLine(status);
    const allow=condition==='safe'||condition==='transport';
    assert.equal(sent.filter(c=>c==='REBOOT').length,allow?1:0);
    assert.equal(sent.some(c=>/^(ARM_|READ_|RESET)/.test(c)),false);
    assert.match(controller.state.message,/Transport counters \(diagnostic\)/);
    if(condition==='transport')assert.match(controller.state.message,/transport_lost=1/);
    if(!allow)assert.match(controller.state.message,/Bridge restart blocked/);
  }
});

test("vehicle preflight allows diagnostic BLE transport_lost and offers reboot on out_overflow", () => {
  const {controller,sent}=harness();identify(controller,{pass:'1'});
  assert.equal(controller.requestVehicle('LIVE').ok,true);
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=2 usb_skipped=0 fw=32');
  assert.equal(sent.at(-1),'ARM_LIVE');
  controller.requestStop();
  controller.handleLine('EVENT stop=idle DE=LOW');
  assert.equal(controller.requestVehicle('LIVE').ok,true);
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=1 transport_lost=2 usb_skipped=0 fw=32');
  assert.equal(controller.state.restartOffer,true);
  assert.match(controller.state.message,/out_overflow=1/);
  assert.match(controller.state.message,/Reboot bridge/);
  assert.equal(controller.requestReboot().ok,true);
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=1 transport_lost=2 usb_skipped=0 fw=32');
  assert.equal(sent.at(-1),'REBOOT');
});

test("local TX2 bench is not blocked by lifetime transport counters", () => {
  const {controller,sent}=harness();identify(controller,{pass:'0'});
  assert.equal(controller.requestBench().ok,true);
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=0 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=3 usb_skipped=1 fw=32');
  assert.equal(sent.at(-1),'TX2_BENCH');
  assert.equal(sent.some(c=>c.startsWith('ARM_')),false);
  controller.handleLine('TX2_BENCH_END result=PASS observed=01B0');
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=3 usb_skipped=1 fw=32');
  assert.equal(controller.state.message,'Bridge self-test passed');
  assert.equal(sent.some(c=>c.startsWith('ARM_')),false);
});

test("vehicle read still refuses DE, stage, armed and fault failures", () => {
  for (const status of [
    'STATUS SME105_USB_BRIDGE_V1 stage=2 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=0',
    'STATUS SME105_USB_BRIDGE_V1 stage=0 DE=HIGH auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=0',
    'STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=11 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=0',
  ]) {
    const {controller,sent}=harness();identify(controller,{pass:'1'});
    controller.requestVehicle('KOEO');
    controller.handleLine(status);
    assert.equal(sent.some(c=>c.startsWith('ARM_')||c==='TX2_BENCH'),false);
    assert.equal(controller.state.restartOffer,false);
  }
});

test("restart precheck cancellation and link loss cannot dispatch a late reboot", () => {
  for (const cancel of ['stop','disconnect']) {
    const {controller,sent}=harness();identify(controller,{pass:'1'});
    controller.requestReboot();
    if(cancel==='stop')controller.requestStop();else controller.onDisconnected();
    controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=19 out_overflow=0 transport_lost=0 usb_skipped=0');
    assert.equal(controller.state.phase,'idle');
    assert.equal(sent.includes('REBOOT'),false);
    assert.equal(sent.includes('STOP'),false);
  }
});

test("controller carries current v24 evidence requirement into the final verdict", () => {
  const {controller}=harness();identify(controller,{pass:'1'});controller.requestVehicle('LIVE');
  controller.handleLine('STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 out_overflow=0 transport_lost=0 usb_skipped=0 fw=24 pad_evidence=2');
  controller.handleLine('EVENT read_armed variant=LIVE valid_ms=15000 no_tx_yet=1');
  controller.handleLine('EVENT session=READ_CANDIDATE');
  for(const [slot,word] of ['01B0','FF5F','21F6','00A0'].entries())controller.handleLine(`TX_PAD slot=${slot} expected=${word} observed=${word} match=1`);
  controller.handleLine('END reason=16 ro_bytes=0 ro_lost=0 uart_errors=0 pad_verified=4 words_started=4 DE=LOW');
  assert.equal(controller.state.lastSession.verdict.valid,false);
  assert.match(controller.state.lastSession.verdict.reasons.join(' '),/provenance/);
});


test("DCL discovery variants arm and transmit only their named fixed probe", () => {
  const commands = {
    ECU_STATUS: "0381", PIDMAP: "005E", DMRMAP: "242E", DMR: "22C6", BOTH: "271E",
  };
  for (const [variant, word] of Object.entries(commands)) {
    const { controller, sent } = harness();
    identify(controller, { pass: "1" });
    const archive = {
      id: `capture-${variant}`, variant, closed: false,
      line() {}, snapshot() { return { closed: this.closed }; }, finish() { this.closed = true; return Promise.resolve(); },
    };
    controller.setArchive(archive);
    assert.equal(controller.requestVehicle(variant).ok, true, variant);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fw=24 pad_evidence=2 out_overflow=0 transport_lost=0 usb_skipped=0 fault=0");
    assert.equal(sent.at(-1), `ARM_${variant}`, variant);
    controller.handleLine(`EVENT read_armed variant=${variant} valid_ms=15000 no_tx_yet=1`);
    assert.equal(sent.at(-1), `READ_${variant}`, variant);
    controller.handleLine("EVENT session=READ_CANDIDATE epoch=5 boot_id=77");
    const expected = ["01B0", "FF5F", word, "00A0"];
    for (let slot = 0; slot < expected.length; ++slot) {
      controller.handleLine(`TX_PAD slot=${slot} expected=${expected[slot]} observed=${expected[slot]} tx_us=${1000 + slot * 3000} done_us=${3000 + slot * 3000} match=1 evidence=2 epoch=5 boot_id=77 tx_seq=${slot + 1} block=0 complete=1`);
    }
    controller.handleLine("RX t_us=16000 byte=AA");
    controller.handleLine("END reason=16 ro_bytes=1 ro_lost=0 uart_errors=0 evidence=2 epoch=5 boot_id=77 witness_started=4 witness_verified=4 pad_verified=4 words_started=4 DE=LOW");
    assert.equal(controller.state.lastSession.verdict.valid, true, variant);
    assert.equal(controller.state.lastSession.dclProbe.word, word, variant);
    assert.equal(controller.state.lastSession.dclProbe.responseBytes, 1, variant);
    assert.equal(controller.state.lastSession.dclProbe.ecuOriginVerified, false, variant);
    assert.equal(controller.state.lastDclProbe.recordingId, archive.id, variant);
    assert.equal(controller.state.lastDclProbe.rawLines.some(line => line.startsWith("RX ")), true, variant);
    assert.deepEqual(sent.filter(command => command.startsWith("ARM_") || command.startsWith("READ_")), [`ARM_${variant}`, `READ_${variant}`]);
  }
});

test("vehicle preflight retains the matching operation recording archive", () => {
  const { controller } = harness();
  identify(controller, { pass: "1" });
  const archive = { id: "capture-1", variant: "DMR", closed: false };
  controller.setArchive(archive);
  assert.equal(controller.requestVehicle("DMR").ok, true);
  assert.equal(controller.state.archive, archive);
});

test("one live MEM experiment creates one archive and appends one comparison result", async () => {
  const { controller, sent } = harness();
  identify(controller, { pass: "1" });
  let archiveCreations = 0;
  let archiveFinishes = 0;
  const outcome = controller.runMemExperiment("MEM", {
    async createArchive(variant, candidate, metadata) {
      archiveCreations += 1;
      assert.equal(variant, "MEM");
      assert.equal(candidate.variantKey, "MEM");
      assert.equal(metadata.experimentId, "MEM");
      return {
        id: "capture-mem-1", variant, closed: false,
        line() {},
        finish() { archiveFinishes += 1; this.closed = true; return Promise.resolve(); },
      };
    },
  });
  await Promise.resolve();
  assert.equal(sent.at(-1), "STATUS", "The specialized runner starts with bridge preflight");
  controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fw=27 pad_evidence=2 out_overflow=0 transport_lost=0 usb_skipped=0 fault=0");
  assert.equal(sent.at(-1), "ARM_MEM");
  controller.handleLine("EVENT read_armed variant=MEM valid_ms=15000 no_tx_yet=1");
  assert.equal(sent.at(-1), "READ_MEM");
  controller.handleLine("EVENT session=READ_CANDIDATE epoch=3 boot_id=77");
  controller.handleLine("END reason=16 ro_bytes=0 ro_lost=0 uart_errors=0 evidence=2 epoch=3 boot_id=77 witness_started=4 witness_verified=4 pad_verified=4 words_started=4 DE=LOW");

  const result = await outcome;
  assert.equal(result.ok, true);
  assert.equal(archiveCreations, 1, "One physical run creates one recording archive");
  assert.equal(archiveFinishes, 1, "One physical run finalizes one archive");
  assert.equal(controller.state.memMatrix.results.length, 1);
  assert.equal(controller.state.memMatrix.results[0].experimentId, "MEM");
  assert.equal(controller.state.memMatrix.results[0].recordingId, "capture-mem-1");
  assert.deepEqual(sent.filter(command => command === "ARM_MEM" || command === "READ_MEM"), ["ARM_MEM", "READ_MEM"]);
});

test("IW1 modeAccepted recognizes all requested variants and requestReboot checks bleAuthConfirmed", () => {
  const modes = {
    PIDMAP_23: 0x23, DMR_REG: 0x22, DMR_RAM0: 0x22, DMR_RAM1: 0x22,
    ECU_STATUS: 0x03, DMRMAP: 0x24, BOTH: 0x27, PIDMAP_TX: 0x41, DMRMAP_TX: 0x42, MEM_SINGLE: 0x42,
  };
  const vparityWord = (high, nibble) => {
    const low = (((((high >> 4) ^ (high & 0x0f) ^ nibble ^ 0x0a) & 0x0f) << 4) | nibble) & 0xff;
    return [high, low];
  };
  for (const [variant, mode] of Object.entries(modes)) {
    const { controller } = harness();
    identify(controller, { pass: "1", fw: "32" });
    assert.equal(controller.requestVehicle(variant).ok, true, variant);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 read_used=0 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 fw=32 pad_evidence=2 out_overflow=0 transport_lost=0 usb_skipped=0 fault=0");
    controller.handleLine(`EVENT read_armed variant=${variant} valid_ms=15000 no_tx_yet=1`);
    controller.handleLine("EVENT session=READ_CANDIDATE epoch=1 boot_id=1");
    let t = 1000;
    const emitWord = (b0, b1) => {
      controller.handleLine(`RX t_us=${t} byte=${b0.toString(16).toUpperCase().padStart(2, "0")}`);
      controller.handleLine(`RX t_us=${t + 1000} byte=${b1.toString(16).toUpperCase().padStart(2, "0")}`);
    };
    for (let fid = 0; fid < 16; fid += 1) {
      const frameT = t;
      emitWord(0x00, 0x00); // sync (slot 0)
      t = frameT + 2500;
      emitWord(...vparityWord(0x00, fid)); // ID word (slot 1)
      t = frameT + 5000;
      emitWord(...vparityWord(fid === 4 ? mode : 0x00, 0)); // IW1 (slot 2)
      t = frameT + 10000;
    }
    controller.handleLine("END reason=16 ro_bytes=96 ro_lost=0 uart_errors=0 evidence=2 epoch=1 boot_id=1 witness_started=4 witness_verified=4 pad_verified=4 words_started=4 DE=LOW");
    assert.equal(controller.state.ecuStatus.currentMode, mode, variant);
    assert.equal(controller.state.ecuStatus.modeAccepted, true, variant);
  }

  const bleReboot = harness();
  bleReboot.controller.onConnected("SME105-DCL", "ble");
  bleReboot.controller.handleLine(EXPECTED_HELLO);
  bleReboot.controller.handleLine(EXPECTED_PINS);
  bleReboot.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE fw=32 profile=BLE ble_auth=1");
  // Simulate missed AUTH OK string while v32 ble_auth=1 confirmed auth.
  bleReboot.controller.state.identity.auth = "";
  assert.equal(bleReboot.controller.requestReboot().ok, true);
  assert.equal(bleReboot.sent.at(-1), "STATUS");
});

test("remote BLE and Wi-Fi transports allow consecutive reads when only usb_skipped is nonzero", () => {
  for (const transport of ["ble", "wifi"]) {
    const { controller, sent } = harness();
    controller.onConnected("SME105-DCL", transport);
    if (transport === "ble") controller.handleLine("AUTH OK transport=BLE");
    controller.handleLine(EXPECTED_HELLO);
    controller.handleLine(EXPECTED_PINS);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 out_overflow=0 transport_lost=0 usb_skipped=24604 fw=33 pad_evidence=2");

    assert.equal(controller.requestVehicle("DMR_RAM2").ok, true, transport);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 out_overflow=0 transport_lost=0 usb_skipped=24604 fw=33 pad_evidence=2");
    assert.equal(sent.at(-1), "ARM_DMR_RAM2", `${transport} must arm even with usb_skipped=24604`);
    controller.handleLine("EVENT read_armed variant=DMR_RAM2 valid_ms=15000 no_tx_yet=1");
    assert.equal(sent.at(-1), "READ_DMR_RAM2", transport);
    controller.handleLine("EVENT session=READ_CANDIDATE epoch=1 boot_id=6C1B2819 session_id=8C0B13F8");
    for (const [slot, word] of ["01B0", "FF5F", "42A6", "00A0"].entries()) {
      controller.handleLine(`TX_PAD slot=${slot} expected=${word} observed=${word} tx_us=${1000 + slot * 3000} done_us=${3000 + slot * 3000} match=1 evidence=2 epoch=1 boot_id=6C1B2819 tx_seq=${slot + 1} block=0 complete=1`);
    }
    controller.handleLine("END reason=16 ro_bytes=0 ro_lost=0 uart_errors=0 evidence=2 epoch=1 boot_id=6C1B2819 witness_started=64 witness_verified=64 pad_verified=4 words_started=4 DE=LOW");
    assert.equal(controller.state.lastSession.verdict.valid, true, transport);

    // Consecutive read with usb_skipped=24604 still works; out_overflow or transport_lost still blocks.
    assert.equal(controller.requestVehicle("PID_SCAN_1").ok, true, transport);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 out_overflow=0 transport_lost=0 usb_skipped=24604 fw=33 pad_evidence=2");
    assert.equal(sent.at(-1), "ARM_PID_SCAN_1", transport);
    controller.requestStop();
    controller.handleLine("EVENT stop=idle DE=LOW");

    assert.equal(controller.requestVehicle("PID_SCAN_2").ok, true, transport);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=1 fault=0 out_overflow=0 transport_lost=0 usb_skipped=24604 fw=33 pad_evidence=2");
    assert.equal(controller.state.lastSession.verdict.status, "BRIDGE_READ_ALREADY_USED", transport);

    assert.equal(controller.requestVehicle("PID_SCAN_3").ok, true, transport);
    controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=1 transport_lost=0 usb_skipped=24604 fw=33 pad_evidence=2");
    assert.equal(sent.at(-1), "STATUS", transport);
    assert.equal(controller.state.restartOffer, true, transport);
  }

  const usb = harness();
  usb.controller.onConnected("USB0", "usb");
  usb.controller.handleLine(EXPECTED_HELLO);
  usb.controller.handleLine(EXPECTED_PINS);
  usb.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=1 fw=33 pad_evidence=2");
  assert.equal(usb.controller.requestVehicle("LIVE").ok, true);
  usb.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 tx2_bench_pass=1 read_used=0 fault=0 armed=NONE out_overflow=0 transport_lost=0 usb_skipped=1 fw=33 pad_evidence=2");
  assert.equal(usb.sent.some(c => c.startsWith("ARM_")), false);
  assert.equal(usb.controller.state.restartOffer, true);
});
