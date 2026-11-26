import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { render, renderLabQueue, showView } from "../js/ui.js";

const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

function makeBaseState(overrides = {}) {
  return {
    link: "ready",
    phase: "idle",
    transport: "ble",
    recovering: false,
    review: { active: false },
    identity: { auth: "OK", helloOk: true, pinsOk: true },
    bench: { pass: true },
    status: {
      raw: "STATUS SME105_USB_BRIDGE_V1 stage=0 DE=LOW auto_tx=0 gate4=1 fw=34 profile=BLE ble_auth=1",
      fields: { fw: "34", profile: "BLE", ble_auth: "1", stage: "0", DE: "LOW", tx2_bench_pass: "1", observe_used: "0" },
    },
    ecuStatus: {},
    log: [],
    recordedVariants: new Set(),
    ...overrides,
  };
}

test("Engineering Lab renders mode guide, 4 stages / 17 ordered steps, and collapsed archive drawer", () => {
  const dom = new JSDOM(html, { url: "https://lab-redesign.test/" });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  const oldGetComputedStyle = globalThis.getComputedStyle;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.getComputedStyle = dom.window.getComputedStyle;
  try {
    render(makeBaseState());

    const guide = document.getElementById("lab-mode-guide");
    assert.ok(guide);
    assert.match(guide.textContent, /nextMode = FF/);
    assert.match(guide.textContent, /80CE 7F20/);
    assert.match(guide.textContent, /8174/);

    const stages = [...document.querySelectorAll("#lab-queue-stages .lab-stage")];
    assert.equal(stages.length, 4);

    const cards = [...document.querySelectorAll("#lab-queue-stages .lab-step-card")];
    assert.equal(cards.length, 17);
    assert.deepEqual(
      cards.map(card => card.querySelector(".lab-step-num")?.textContent?.trim()),
      ["01", "02", "03", "04", "05", "06", "07", "08", "09", "10", "11", "12", "13", "14", "15", "16", "17"],
    );

    // Every card has vehicle-state chip, key-cycle chip, and Run button.
    for (const card of cards) {
      assert.ok(card.querySelector(".chip-state")?.textContent?.trim());
      const keyChip = card.querySelector('[class*="chip-key-"]');
      assert.ok(keyChip?.textContent?.trim());
      const btn = card.querySelector("button[data-lab-step-id]");
      assert.ok(btn);
      assert.equal(btn.disabled, false, `Expected ${card.dataset.stepId} Run button enabled on fw=34`);
    }

    // Stage 4 required_after chips on CHANGE_BAUD and GO_OFFLINE.
    for (const id of ["CHANGE_BAUD", "GO_OFFLINE"]) {
      const card = document.querySelector(`.lab-step-card[data-step-id="${id}"]`);
      assert.ok(card?.querySelector(".chip-key-required"), `${id} must display chip-key-required`);
    }

    // Legacy explorer & workflows remain intact inside collapsed #lab-explorer-archive.
    const archive = document.getElementById("lab-explorer-archive");
    assert.ok(archive);
    assert.equal(archive.open, false);
    for (const id of [
      "lab-sec-explorer",
      "dcl-command-list",
      "dcl-command-firmware",
      "dcl-run-action",
      "lab-workflows",
      "lab-sec-discovery",
      "lab-sec-mem",
      "lab-sec-procedures",
      "listen-9600",
      "observe-2400",
      "passive-monitor-status",
    ]) {
      assert.ok(archive.querySelector(`#${id}`), `Archive must preserve #${id}`);
    }
    assert.equal(document.getElementById("lab-advanced-panel")?.open, false);
  } finally {
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
    globalThis.getComputedStyle = oldGetComputedStyle;
  }
});

test("Output State Check moved to #view-codes and proven jump buttons navigate cleanly", () => {
  const dom = new JSDOM(html, { url: "https://lab-codes.test/" });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  try {
    renderLabQueue(makeBaseState());

    const viewLab = document.getElementById("view-lab");
    const viewCodes = document.getElementById("view-codes");
    assert.equal(viewLab.querySelector(".output-state-check"), null, ".output-state-check must be removed from #view-lab");
    const outputPanel = document.getElementById("output-state-panel");
    assert.ok(outputPanel);
    assert.equal(outputPanel.closest("#view-codes"), viewCodes);
    assert.ok(outputPanel.querySelector(".output-state-check"));
    assert.ok(document.getElementById("output-koeo-bit14"));
    assert.ok(document.getElementById("output-state-steps"));
    assert.ok(document.getElementById("output-observation"));
    assert.ok(document.getElementById("output-state-log"));
    assert.equal(outputPanel.querySelectorAll("[data-output-step]").length, 5);

    const liveJump = document.querySelector('#lab-proven-jumps button[data-jump-view="live"]');
    const codesJump = document.querySelector('#lab-proven-jumps button[data-jump-view="codes"]');
    assert.ok(liveJump);
    assert.ok(codesJump);
    assert.match(codesJump.textContent, /Faults & Self-Tests/);

    showView("lab");
    assert.equal(viewLab.hidden, false);
    assert.equal(viewCodes.hidden, true);
    showView(codesJump.dataset.jumpView);
    assert.equal(viewLab.hidden, true);
    assert.equal(viewCodes.hidden, false);
  } finally {
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
  }
});

test("Lab step buttons gate by connection, firmware version, and Recorded chip state", () => {
  const dom = new JSDOM(html, { url: "https://lab-gating.test/" });
  const oldWindow = globalThis.window;
  const oldDocument = globalThis.document;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  try {
    // Disconnected: all Run buttons disabled.
    renderLabQueue(makeBaseState({ link: "disconnected" }));
    for (const btn of document.querySelectorAll("#lab-queue-stages button[data-lab-step-id]")) {
      assert.equal(btn.disabled, true);
      assert.match(btn.title, /Connect bridge/i);
    }

    // Connected with fw=33: PID_SCAN_1..5 enabled, PID_SCAN_NEW (v34) disabled, Recorded chip on PIDMAP_23 & OFF.
    renderLabQueue(makeBaseState({
      status: { fields: { fw: "33", profile: "BLE", ble_auth: "1", stage: "0", DE: "LOW" } },
      recordedVariants: new Set(["PIDMAP_23", "OFF"]),
    }));
    assert.equal(document.querySelector('button[data-lab-step-id="PID_SCAN_1"]').disabled, false);
    assert.equal(document.querySelector('button[data-lab-step-id="DMR_RAM2"]').disabled, false);
    const newScanBtn = document.querySelector('button[data-lab-step-id="PID_SCAN_NEW"]');
    assert.equal(newScanBtn.disabled, true);
    assert.match(newScanBtn.title, /v34/);

    // Connected with fw=32: v33 probes also disabled.
    renderLabQueue(makeBaseState({
      status: { fields: { fw: "32", profile: "BLE", ble_auth: "1", stage: "0", DE: "LOW" } },
      recordedVariants: new Set(["PIDMAP_23", "OFF"]),
    }));
    assert.equal(document.querySelector('button[data-lab-step-id="PIDMAP_23"]').disabled, false);
    assert.equal(document.querySelector('button[data-lab-step-id="DMR_RAM1"]').disabled, false);
    for (const id of ["PID_SCAN_1", "PID_SCAN_2", "PID_SCAN_3", "PID_SCAN_4", "PID_SCAN_5", "DMR_RAM2", "DMR_RAM3"]) {
      const btn = document.querySelector(`button[data-lab-step-id="${id}"]`);
      assert.equal(btn.disabled, true, `${id} must be disabled on fw=32`);
      assert.match(btn.title, /v33/);
    }
    assert.equal(document.querySelector('.lab-step-card[data-step-id="PIDMAP_23"] .chip-recorded').hidden, false);
    assert.equal(document.querySelector('.lab-step-card[data-step-id="GO_OFFLINE"] .chip-recorded').hidden, false);
    assert.equal(document.querySelector('.lab-step-card[data-step-id="DMR_RAM2"] .chip-recorded').hidden, true);

    // Connected with fw=34: all 17 enabled.
    renderLabQueue(makeBaseState());
    for (const btn of document.querySelectorAll("#lab-queue-stages button[data-lab-step-id]")) {
      assert.equal(btn.disabled, false);
    }
  } finally {
    dom.window.close();
    globalThis.window = oldWindow;
    globalThis.document = oldDocument;
  }
});
