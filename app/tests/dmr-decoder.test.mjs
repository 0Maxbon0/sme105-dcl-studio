import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeDmrBlocks, decodePidMapBlocks } from "../js/dmr-decoder.js";

const vectors = JSON.parse(readFileSync(new URL("../../tests/fixtures/dmr_decoder_vectors.json", import.meta.url), "utf8"));

test("shared DMR vectors preserve raw unscaled bytes and resolve profile addresses", () => {
  const decoded = decodeDmrBlocks(vectors.dmr, vectors.dmr.profile);
  assert.equal(decoded.blocks[0].currentMode, 0x22);
  assert.equal(decoded.blocks[0].dmrBase, 0x10);
  assert.equal(decoded.values[0].address, 0x10);
  assert.equal(decoded.values[0].firstByte, 0x12);
  assert.equal(decoded.values[0].lastByte, 0x34);
  assert.equal(decoded.values[0].min, 0x12);
  assert.equal(decoded.values[0].max, 0x34);
  assert.equal(decoded.values[0].changed, true);
  assert.deepEqual(decoded.values[0].uniqueValues, [0x12, 0x34]);
  assert.equal(decoded.values[0].evidenceStatus, "Observed raw unscaled byte");
  assert.equal(decoded.values[0].baseEvidence, "Base from profile DMR_REG");
  assert.equal(decoded.values.find((value) => value.address === 0x11).badParityCount, 1);
});

test("shared PID map vectors retain slots and classify known versus undiscovered IDs", () => {
  const decoded = decodePidMapBlocks(vectors.pidmap);
  assert.deepEqual(decoded.pids.map((pid) => pid.pid), [1, 0x40, 0xC8]);
  assert.equal(decoded.pids[0].status, "known_in_live");
  assert.equal(decoded.pids[0].slots[0].slot, 4);
  assert.equal(decoded.pids[1].status, "undiscovered_on_sme105");
});
