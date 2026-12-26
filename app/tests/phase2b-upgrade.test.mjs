import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { COMMAND_CATALOGUE, FACTORY_PROCEDURES, TIMEOUTS, VARIANTS, VERSION, firmwareCompatibility } from "../js/protocol.js";
import { createController, extractMemResponseHex } from "../js/controller.js";
import { createKoerGuide } from "../js/koer-guide.js";
import { decodeStatusBlock } from "../js/cart-status.js";
import { decodeDmrBlocks, decodePidMapBlocks } from "../js/dmr-decoder.js";
import { JSDOM } from "jsdom";
import { renderFrameInspectorCards } from "../js/frame-inspector.js";
import { render, renderSettings } from "../js/ui.js";

const source = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
function connected(fault = "0") {
  const sent = [];
  const controller = createController({ send: command => sent.push(command) });
  controller.onConnected("SME105 BLE", "ble");
  controller.handleLine("AUTH OK transport=BLE");
  controller.handleLine("HELLO SME105_USB_BRIDGE_V1 protocol=1 usb_baud=115200 no_auto_tx=1");
  controller.handleLine("PINS ro16=GPIO16_UART1 de18=GPIO18_RMT2..5 di17=GPIO17_UART2_TX+PAD_RX no_arbitrary_tx=1");
  controller.handleLine(`STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 read_used=1 tx2_bench_pass=0 fault=${fault} fw=32 profile=BLE ble_auth=1`);
  return { controller, sent };
}

test("App 2.13.0 exposes v32/v33/v34 fixed read profiles and enforces firmware minimums", () => {
  assert.equal(VERSION, "2.13.0");
  assert.equal(COMMAND_CATALOGUE.PID_SCAN_NEW.requiredFirmwareVersion, 34);
  assert.equal(firmwareCompatibility(COMMAND_CATALOGUE.PID_SCAN_NEW, "33").supported, false);
  assert.equal(firmwareCompatibility(COMMAND_CATALOGUE.PID_SCAN_NEW, "34").supported, true);
  assert.equal(VARIANTS.PIDMAP_23.timeoutMs, 13000);
  assert.equal(VARIANTS.PIDMAP_23.expectMs, 10000);
  for (const id of ["PIDMAP_23", "DMR_REG", "DMR_RAM0", "DMR_RAM1"]) {
    assert.equal(VARIANTS[id].timeoutMs, 13000, `${id} capture watchdog includes the 3 second margin`);
    assert.equal(VARIANTS[id].expectMs, 10000, `${id} expected capture duration remains 10 seconds`);
    const candidate = COMMAND_CATALOGUE[id];
    assert.equal(candidate.requiredFirmwareVersion, 32);
    assert.equal(candidate.classification, "READ_ONLY");
    assert.equal(firmwareCompatibility(candidate, "30").supported, false);
    assert.equal(firmwareCompatibility(candidate, "31").supported, false);
    assert.equal(firmwareCompatibility(candidate, "32").supported, true);
  }
  assert.equal(COMMAND_CATALOGUE.PIDMAP_23.commandWord, "235E");
  assert.match(COMMAND_CATALOGUE.DMR_REG.description, /0x0010..0x004B/);
  assert.match(COMMAND_CATALOGUE.DMR_RAM0.description, /0x0081..0x00BC/);
  assert.match(COMMAND_CATALOGUE.DMR_RAM1.description, /0x0101..0x013C/);
  assert.deepEqual(Object.keys(FACTORY_PROCEDURES).sort(), ["CYLINDER_BALANCE_TEST", "OUTPUT_SWITCH_TEST"]);
});

test("LHBH1 state-modifying modes stay in the reference catalogue and cannot be sent", () => {
  for (const id of ["LHBH1_46", "LHBH1_43", "LHBH1_45"]) {
    const candidate = Object.values(COMMAND_CATALOGUE).find(item => item.id === id);
    assert.equal(candidate.sendable, false);
    assert.match(candidate.blockedReason, /verified DMR\/KAM readback/);
    assert.match(candidate.blockedReason, /J3 port/);
    assert.equal(candidate.armCommand, null);
  }
});

test("LISTEN_9600 directly requests passive capture without bench or arm commands", () => {
  assert.equal(VARIANTS.LISTEN_9600.timeoutMs, 13000, "10 second listen plus 3 second watchdog");
  assert.equal(VARIANTS.LISTEN_9600.expectMs, 10000);
  assert.equal(VARIANTS.OBSERVE.timeoutMs, TIMEOUTS.DCL_PROBE);
  assert.equal(VARIANTS.OBSERVE.expectMs, 10000);
  const { controller, sent } = connected();
  const archive = { id: "passive", variant: "LISTEN_9600", closed: false, line() {} };
  controller.setArchive(archive);
  assert.equal(controller.requestPassiveCapture("LISTEN_9600").ok, true);
  assert.equal(sent.at(-1), "LISTEN_9600");
  assert.equal(sent.some(value => /^(TX2_BENCH|ARM_|READ_)/.test(value)), false);
  assert.equal(controller.state.op.kind, "passive");
  assert.equal(controller.state.lastSession, null);
});

test("passive capture and RESET_IDLE reject offline review and unverified BLE identity", () => {
  const review = connected("4");
  review.sent.length = 0;
  review.controller.state.review = { active: true };
  assert.equal(review.controller.requestPassiveCapture("LISTEN_9600").ok, false);
  assert.equal(review.controller.resetIdle().ok, false);
  assert.deepEqual(review.sent, []);

  const unauthenticated = connected("4");
  unauthenticated.sent.length = 0;
  unauthenticated.controller.state.identity.auth = "";
  unauthenticated.controller.state.status.fields.ble_auth = "0";
  assert.equal(unauthenticated.controller.requestPassiveCapture("LISTEN_9600").ok, false);
  assert.equal(unauthenticated.controller.resetIdle().ok, false);
  assert.deepEqual(unauthenticated.sent, []);
});

test("OBSERVE stays firmware-gated and RESET_IDLE allows rearmable fault 19", () => {
  const latched = connected("19");
  assert.equal(latched.controller.resetIdle().ok, true);
  assert.equal(latched.sent.at(-1), "RESET_IDLE");
  const fatal = connected("11");
  assert.equal(fatal.controller.resetIdle().ok, false);
  const allowed = connected("4");
  assert.equal(allowed.controller.resetIdle().ok, true);
  assert.equal(allowed.sent.at(-1), "RESET_IDLE");
  assert.equal(allowed.controller.requestPassiveCapture("OBSERVE").ok, false, "OBSERVE is blocked until this boot's bench pass and unused latch are confirmed");
  allowed.controller.handleLine("STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 read_used=1 tx2_bench_pass=1 observe_used=0 fault=0 fw=32 profile=BLE ble_auth=1");
  assert.equal(allowed.controller.requestPassiveCapture("OBSERVE").ok, true);
  assert.equal(allowed.sent.at(-1), "OBSERVE");
  assert.equal(allowed.sent.includes("TX2_BENCH"), false, "the firmware enforces its existing per-boot bench prerequisite");
});

test("v32 UI surfaces passive procedures, reset gating, IW1, raw inspectors and operator-only checklist", () => {
  const html = source("index.html");
  const ui = source("js/ui.js");
  const analysis = source("js/analysis-ui.js");
  const app = source("js/app.js");
  assert.match(html, /Passive 9600 Listen — Zero TX/);
  assert.match(html, /2400-Baud Bus Observe/);
  assert.match(html, /RESET_IDLE|Clear Read Latch/);
  assert.match(html, /ECU Status \(IW1\)/);
  assert.match(html, /no additional DCL opcode is sent/i);
  assert.match(ui, /Self-Test Complete \(Bit 14\)/);
  assert.match(analysis, /Changed only/);
  assert.match(analysis, /Observed raw unscaled bytes — no inferred sensor names/);
  assert.match(app, /IW1_BIT14_TRANSITION/);
  assert.match(app, /OBSERVE is treated as vehicle-active/);
});

test("firmware v32 STATUS profile and BLE auth remain additive to v30/v31 identity", () => {
  const { controller } = connected();
  assert.equal(controller.state.status.fields.profile, "BLE");
  assert.equal(controller.state.status.fields.ble_auth, "1");
  for (const fw of ["30", "31"]) {
    const legacy = createController();
    legacy.onConnected("SME105 BLE", "ble");
    legacy.handleLine("AUTH OK transport=BLE");
    legacy.handleLine("HELLO SME105_USB_BRIDGE_V1 protocol=1 usb_baud=115200 no_auto_tx=1");
    legacy.handleLine("PINS ro16=GPIO16_UART1 de18=GPIO18_RMT2..5 di17=GPIO17_UART2_TX+PAD_RX no_arbitrary_tx=1");
    legacy.handleLine(`STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 read_used=0 tx2_bench_pass=0 fault=0 fw=${fw}`);
    assert.equal(legacy.state.identity.auth, "OK", `fw ${fw} remains accepted without v32 STATUS fields`);
  }
});

test("legacy MEM hex extraction reads both RX and compact RXB records", () => {
  assert.equal(extractMemResponseHex([
    "RX t_us=10 byte=ab",
    "RXB t_us=20 seq_start=4 data=01a2FF dt=0,1,2",
  ]), "AB 01 A2 FF");
});

test("IW1 status decodes mode, ROM, DMR base and Bit 14; KOER guide only observes a real transition", () => {
  const fixture = JSON.parse(readFileSync(new URL("../../tests/fixtures/cart_status_vectors.json", import.meta.url), "utf8"));
  const decoded = decodeStatusBlock(fixture.blocks.find(block => block.name === "code-read-status").frames);
  assert.equal(decoded.currentMode, 0x26);
  assert.equal(decoded.romId, 0x38AD);
  assert.equal(typeof decoded.dmrBase, "number");
  const events = [];
  const guide = createKoerGuide({ now: () => 1000, journal: (type, detail) => events.push({ type, detail }) });
  guide.start("koer-1");
  guide.evidence({ type: "IW1_BIT14_TRANSITION", previous: false, value: true, label: "IW1 Bit 14 observed" });
  assert.equal(guide.state.phase, "RESULT_PHASE");
  assert.equal(guide.state.bit14Observed, true);
  assert.equal(guide.state.verifiedSuccess, false);
  assert.equal(guide.state.prompt, null);
  assert.equal(events.at(-1).detail.authenticatedOperatorCue, false);
});

test("DMR and PID-map decoding expose changed raw bytes and discovery classes", () => {
  const vectors = JSON.parse(readFileSync(new URL("../../tests/fixtures/dmr_decoder_vectors.json", import.meta.url), "utf8"));
  const dmr = decodeDmrBlocks(vectors.dmr, "DMR_REG");
  const pidMap = decodePidMapBlocks(vectors.pidmap);
  assert.equal(dmr.values.some(value => value.changed), true);
  assert.match(dmr.evidenceStatus, /raw unscaled/);
  assert.deepEqual(new Set(pidMap.pids.map(item => item.status)), new Set(["known_in_live", "undiscovered_on_sme105"]));
});

test("Output State Check is an operator-only checklist following KOEO 253E", () => {
  const html = source("index.html");
  const dom = new JSDOM(html);
  const panel = dom.window.document.querySelector(".output-state-check");
  assert.ok(panel);
  assert.equal(panel.querySelectorAll("[data-output-step]").length, 5);
  assert.match(panel.textContent, /cooling fan may energize unexpectedly/i);
  assert.match(panel.textContent, /fuel injectors are NOT energized/i);
  assert.match(panel.textContent, /no additional DCL opcode is sent/i);
  dom.window.close();
});

test("Bridge profile displays from STATUS and RESET_IDLE is enabled only for safe rearmable IDLE", () => {
  const dom = new JSDOM(source("index.html"), { url: "https://settings.test/" });
  const oldWindow = globalThis.window, oldDocument = globalThis.document;
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  try {
    const state = { link: "ready", transport: "ble", identity: { auth: "OK", helloOk: true, pinsOk: true }, status: { fields: { fw: "32", profile: "BLE", stage: "0", DE: "LOW", read_used: "1", fault: "4" } } };
    renderSettings(state);
    assert.equal(document.getElementById("settings-fw-profile").textContent, "Bridge profile: BLE");
    assert.equal(document.getElementById("reset-idle-btn").disabled, false);
    state.status.fields.fault = "19";
    renderSettings(state);
    assert.equal(document.getElementById("reset-idle-btn").disabled, false);
    state.status.fields.fault = "11";
    renderSettings(state);
    assert.equal(document.getElementById("reset-idle-btn").disabled, true);
    assert.match(document.getElementById("reset-idle-help").textContent, /fault 11.*Reboot is required/);
  } finally {
    dom.window.close(); globalThis.window = oldWindow; globalThis.document = oldDocument;
  }
});

test("Passive buttons enforce firmware, bench, latch, recovering, and review guards", () => {
  const dom = new JSDOM(source("index.html"), { url: "https://passive.test/" });
  const oldWindow = globalThis.window, oldDocument = globalThis.document, oldBody = globalThis.getComputedStyle;
  globalThis.window = dom.window; globalThis.document = dom.window.document;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  try {
    const baseState = () => ({
      link: "ready", phase: "idle", transport: "ble", recovering: false, review: { active: false },
      identity: { auth: "OK", helloOk: true, pinsOk: true },
      status: { raw: "STATUS SME105_USB_BRIDGE_V1 fw=32 tx2_bench_pass=0 observe_used=0", fields: { fw: "32", profile: "BLE", ble_auth: "1", stage: "0", DE: "LOW", tx2_bench_pass: "0", observe_used: "0" } },
      bench: { pass: false }, log: [], ecuStatus: {},
    });
    const state = baseState();
    render(state);
    assert.equal(document.getElementById("listen-9600").disabled, false);
    assert.equal(document.getElementById("observe-2400").disabled, true, "OBSERVE disabled until tx2_bench_pass=1");

    state.status.fields.tx2_bench_pass = "1";
    render(state);
    assert.equal(document.getElementById("observe-2400").disabled, false);

    state.status.fields.observe_used = "1";
    render(state);
    assert.equal(document.getElementById("observe-2400").disabled, true, "OBSERVE disabled when observe_used!=0");

    state.status.fields.observe_used = "0";
    state.status.fields.fw = "29";
    render(state);
    assert.equal(document.getElementById("listen-9600").disabled, true, "LISTEN_9600 disabled when fw < 30");

    state.status.fields.fw = "32";
    state.review = { active: true, pids: {}, codes: [], metadata: { id: "rec-1" }, position: 0 };
    render(state);
    assert.equal(document.getElementById("listen-9600").disabled, true, "LISTEN_9600 disabled in review");
    assert.equal(document.getElementById("observe-2400").disabled, true, "OBSERVE disabled in review");
  } finally {
    dom.window.close(); globalThis.window = oldWindow; globalThis.document = oldDocument; globalThis.getComputedStyle = oldBody;
  }
});
