import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import {
  LHBH1_FLAG_INIT,
  decodeStatusBlock,
  formatEcuStatusPanel,
  parityOk,
  summarizeCartStatus,
} from "../js/cart-status.js";
import { renderFrameInspectorCards } from "../js/frame-inspector.js";

const vectors = JSON.parse(readFileSync(new URL("../../tests/fixtures/cart_status_vectors.json", import.meta.url), "utf8"));

function expectBlock(name) {
  return vectors.blocks.find((block) => block.name === name);
}

test("shared vectors decode IW1 status with LHBH1 order and parity rejection", () => {
  assert.equal(LHBH1_FLAG_INIT, vectors.flagInit);
  for (const vector of vectors.blocks) {
    const decoded = decodeStatusBlock(vector.frames);
    const expect = vector.expect;
    for (const [key, value] of Object.entries(expect)) {
      if (key === "currentHex") {
        assert.equal(decoded.fields.currentMode.hex, value, vector.name);
      } else if (key === "data12" || key === "upperNibble") {
        assert.equal(decoded.fields.currentMode[key], value, vector.name);
      } else if (key === "flagsMatchInit") {
        assert.equal(decoded.dclFlags === LHBH1_FLAG_INIT, value, vector.name);
      } else {
        assert.equal(decoded[key], value, `${vector.name} ${key}`);
      }
    }
    for (const frame of vector.frames) {
      const word = frame.words.find((item) => item.slot === 1 || item.slot === 2);
      if (vector.name === "bad-parity-discarded" && frame.frameId === 4) {
        assert.equal(parityOk(word.firstByte, word.secondByte), false);
      }
    }
  }
});

test("mode transition accepts a later DIAGMODE and marks an already-present mode weak", () => {
  const idle = { frameId: 4, t_us: 1000, periodUs: 10000, words: [{ slot: 0, firstByte: 0, secondByte: 0xE4 }, { slot: 1, firstByte: 0x00, secondByte: 0xA0 }] };
  const entered = { frameId: 4, t_us: 200000, periodUs: 42500, words: [{ slot: 0, firstByte: 0, secondByte: 0xE4 }, { slot: 1, firstByte: 0x26, secondByte: 0xE0 }] };
  const changed = summarizeCartStatus([idle, entered], { commands: [{ word: "260E", t_us: 150000, source: "TX_PAD" }] });
  assert.deepEqual(changed.collapsedModes, [0x00, 0x26]);
  assert.equal(changed.commands[0].accepted, true);
  assert.equal(changed.commands[0].weak, false);
  assert.equal(changed.periods.some((item) => item.value === 42.5), true);

  const stayed = summarizeCartStatus(
    [idle, { ...idle, t_us: 200000 }],
    { commands: [{ word: "004E", t_us: 150000, source: "TX_PAD" }] },
  );
  assert.equal(stayed.commands[0].accepted, true);
  assert.equal(stayed.commands[0].weak, true);
});

test("frame inspector shows an ECU status (IW1) panel only when a status word decodes", () => {
  const frames = expectBlock("code-read-status").frames.map((frame) => ({ ...frame, txWitnesses: [] }));
  const { window } = new JSDOM("<section></section>");
  const container = window.document.querySelector("section");
  const html = renderFrameInspectorCards(frames, container);
  assert.match(html, /ECU status \(IW1\)/);
  assert.match(html, /Current 26/);
  assert.match(html, /self-test complete/);
  assert.match(html, /ROM ID 38AD/);
  assert.match(html, /unverified on SME-105/);
  assert.match(html, /Swapped flags 1FFC/);
  assert.match(html, /ROM AD38/);
  assert.equal(container.querySelector("[data-ecu-status='iw1']").getAttribute("aria-label"), "ECU status (IW1)");
  window.close();

  const bare = { innerHTML: "" };
  const without = renderFrameInspectorCards([{ frameId: 0, periodUs: 10000, words: [], txWitnesses: [] }], bare);
  assert.equal(formatEcuStatusPanel([]), "");
  assert.doesNotMatch(without, /ECU status \(IW1\)/);
});
