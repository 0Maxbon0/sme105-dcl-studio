import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { decodeAdPairs, decodeDmrBlocks, decodePidMapBlocks, decodePidScanBlocks } from "../js/dmr-decoder.js";
import { dclVParityByte } from "../js/protocol.js";

const vectors = JSON.parse(readFileSync(new URL("../../tests/fixtures/dmr_decoder_vectors.json", import.meta.url), "utf8"));

function vword(data, nibble = 0) {
  return { firstByte: data & 0xFF, secondByte: dclVParityByte(data & 0xFF, nibble) };
}

function makeTimedBlock({ mode, fidWords }) {
  const frames = [];
  for (let fid = 0; fid < 16; fid += 1) {
    const t0 = 1_000_000 + fid * 22_500;
    const words = [{ slot: 0, t_us: t0 + 2500, ...vword(0x00, fid) }];
    if (fid < 12) {
      const iw1 = fid === 4 ? mode : 0x00;
      words.push({ slot: 1, t_us: t0 + 5000, ...vword(iw1, 0) });
    }
    const extra = fidWords(fid) || [];
    // Mimic frame-inspector sequential slot numbering (slots 1..4 on frames 12..15 when IW1 is omitted).
    let seqSlot = fid < 12 ? 2 : 1;
    extra.forEach((word, col) => {
      words.push({ slot: seqSlot++, t_us: t0 + (3 + col) * 2500, ...word });
    });
    frames.push({ frameId: fid, t_us: t0, words });
  }
  return { frames };
}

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

test("DMR decoder recovers all 60 addresses including frames 12..15 with silent IW1 and supports RAM2/RAM3", () => {
  for (const [profile, base, startOffset] of [
    ["DMR_REG", 0x00, 0x10],
    ["DMR_RAM0", 0x80, 0x01],
    ["DMR_RAM1", 0x100, 0x01],
    ["DMR_RAM2", 0x140, 0x01],
    ["DMR_RAM3", 0x180, 0x01],
  ]) {
    const block = makeTimedBlock({
      mode: 0x22,
      fidWords: (fid) => fid >= 1 ? [0, 1, 2, 3].map((col) => vword(startOffset + (fid - 1) * 4 + col, 0)) : [],
    });
    const decoded = decodeDmrBlocks({ blocks: [block] }, profile);
    assert.equal(decoded.values.length, 60, profile);
    assert.equal(decoded.values[0].address, base + startOffset, profile);
    assert.equal(decoded.values[59].address, base + startOffset + 59, profile);
    for (let i = 0; i < 60; i += 1) {
      assert.equal(decoded.values[i].address, base + startOffset + i, profile);
      assert.equal(decoded.values[i].lastByte, startOffset + i, profile);
    }
  }
});

test("decodeAdPairs computes 10-bit 8061 A/D preview counts, volts, and verified SME-105 labels in 0x0100..0x013F", () => {
  const ad = decodeAdPairs([
    { address: 0x0106, lastByte: 0x80, changed: false },
    { address: 0x0107, lastByte: 0x6D, changed: true },
    { address: 0x0108, lastByte: 0xC0, changed: false },
    { address: 0x0109, lastByte: 0x21, changed: false },
    { address: 0x010E, lastByte: 0xC0, changed: false },
    { address: 0x010F, lastByte: 0x67, changed: false },
    { address: 0x0110, lastByte: 0x00, changed: true },
    { address: 0x0111, lastByte: 0x52, changed: true },
    { address: 0x0118, lastByte: 0xC0, changed: true },
    { address: 0x0119, lastByte: 0x2C, changed: true },
    { address: 0x0140, lastByte: 0xFF, changed: false },
    { address: 0x0141, lastByte: 0xFF, changed: false },
  ]);
  assert.match(ad.evidenceStatus, /Candidate 10-bit 8061 A\/D interpretation — unverified/);
  assert.equal(ad.pairs.length, 5);
  assert.equal(ad.pairs[0].count10, 438);
  assert.ok(Math.abs(ad.pairs[0].volts - (438 * 5.0 / 1024)) < 1e-9);
  assert.equal(ad.pairs[0].changed, true);
  assert.equal(ad.pairs[0].correlationLabel, "Unverified candidate");
  assert.equal(ad.pairs[1].count10, 135);
  assert.match(ad.pairs[1].correlationLabel, /IOCC \(PID 0x2E\)/);
  assert.equal(ad.pairs[3].count10, 328);
  assert.match(ad.pairs[3].correlationLabel, /IEGR \(PID 0x07\)/);
  assert.match(ad.pairs[4].correlationLabel, /ITP \(PID 0x09\)/);
});

test("decodePidScanBlocks decodes mode-21H 12-bit slots across PID_SCAN_1..5 and highlights new PIDs", () => {
  const loadBlock = makeTimedBlock({ mode: 0x41, fidWords: () => [] });
  const dataBlock1 = makeTimedBlock({
    mode: 0x21,
    fidWords: (fid) => fid >= 1 ? [0, 1, 2, 3].map((col) => {
      const pid = 1 + (fid - 1) * 4 + col;
      if (pid === 0x01) return vword(0xFA, 0x00); // known_in_live
      if (pid === 0x3C) return vword(0x55, 0x03); // undiscovered non-zero (0x355)
      return vword(0x00, 0x00);
    }) : [],
  });
  const dataBlock2 = makeTimedBlock({
    mode: 0x21,
    fidWords: (fid) => fid >= 1 ? [0, 1, 2, 3].map((col) => {
      const pid = 1 + (fid - 1) * 4 + col;
      if (pid === 0x3C) return vword(0x66, 0x03);
      return vword(0x00, 0x00);
    }) : [],
  });
  const scan1 = decodePidScanBlocks({ blocks: [loadBlock, dataBlock1, dataBlock2] }, "PID_SCAN_1");
  assert.equal(scan1.pids.length, 60);
  const p1 = scan1.pids.find((p) => p.pid === 0x01);
  assert.equal(p1.knownName, "N");
  assert.equal(p1.inLive, true);
  assert.equal(p1.status, "known_in_live");
  assert.equal(p1.nonZero, true);
  const p3c = scan1.pids.find((p) => p.pid === 0x3C);
  assert.equal(p3c.status, "undiscovered_on_sme105");
  assert.equal(p3c.minRaw, 0x355);
  assert.equal(p3c.maxRaw, 0x366);
  assert.equal(p3c.changed, true);
  assert.equal(p3c.nonZero, true);
  assert.deepEqual(scan1.newNonZeroPids.map((p) => p.pid), [0x3C]);

  const scan5Block = makeTimedBlock({
    mode: 0x21,
    fidWords: (fid) => fid >= 1 && fid <= 4 ? [0, 1, 2, 3].map((col) => vword((fid === 4 && col === 2) ? 0x2A : 0x00, 0)) : [],
  });
  const scan5 = decodePidScanBlocks({ blocks: [loadBlock, scan5Block] }, "PID_SCAN_5");
  assert.equal(scan5.pids.length, 15);
  assert.equal(scan5.pids[0].pid, 0xF1);
  assert.equal(scan5.pids.at(-1).pid, 0xFF);
  assert.equal(scan5.pids.at(-1).nonZero, true);

  const scanNewBlock = makeTimedBlock({
    mode: 0x21,
    fidWords: (fid) => fid >= 1 && fid <= 13 ? [0, 1, 2, 3].map((col) => vword((fid === 13 && col === 3) ? 0x77 : (fid === 1 && col === 0) ? 0x11 : 0x00, 0)) : [],
  });
  const scanNew = decodePidScanBlocks({ blocks: [loadBlock, scanNewBlock] }, "PID_SCAN_NEW");
  assert.equal(scanNew.pids.length, 52);
  assert.equal(scanNew.pids[0].pid, 0x1C);
  assert.equal(scanNew.pids[0].firstRaw, 0x11);
  assert.equal(scanNew.pids.at(-1).pid, 0xF8);
  assert.equal(scanNew.pids.at(-1).firstRaw, 0x77);
});
