/** Offline DMR/PID-map/PID-scan value decoder over already reconstructed CART blocks. */
import { decodeStatusBlock, parityOk } from "./cart-status.js";
import { ALL_LIVE_PIDS, PIDS } from "./pids.js";

const PROFILES = new Set([
  "MEM_PARITY", "MEM", "MEM_OFF0", "DMR", "DMR_REG", "DMR_RAM0", "DMR_RAM1", "DMR_RAM2", "DMR_RAM3", "DMRMAP", "BOTH",
]);
const PID_SCAN_BASES = Object.freeze({
  PID_SCAN_1: 0x01,
  PID_SCAN_2: 0x3D,
  PID_SCAN_3: 0x79,
  PID_SCAN_4: 0xB5,
  PID_SCAN_5: 0xF1,
});
const PID_SCAN_NEW_LIST = Object.freeze([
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
]);
const SME105_AD_LABELS = Object.freeze({
  0x0108: "Observed 2026-11-26: IOCC (PID 0x2E)",
  0x010A: "Observed 2026-11-26: IVCAL (PID 0x0B)",
  0x010C: "Observed 2026-11-26: IECT (PID 0x06)",
  0x010E: "Observed 2026-11-26: IACT (PID 0x05)",
  0x0110: "Observed 2026-11-26: IEGR (PID 0x07)",
  0x0112: "Observed 2026-11-26: INDS (PID 0x2F)",
  0x0114: "Observed 2026-11-26: IEGO1 (PID 0x08)",
  0x0116: "Observed 2026-11-26: Matches PID 0x1C",
  0x0118: "Observed 2026-11-26: ITP (PID 0x09)",
});
const LIVE = new Set(ALL_LIVE_PIDS);
const hex = (v, width = 2) => Number(v).toString(16).toUpperCase().padStart(width, "0");
const valueOf = (word) => word?.firstByte ?? word?.first ?? word?.rawBytes?.[0] ?? null;
const secondOf = (word) => word?.secondByte ?? word?.second ?? word?.rawBytes?.[1] ?? null;
const frameId = (frame) => Number(frame?.frameId ?? frame?.id ?? frame?.fid);

function indexedWords(frame) {
  const map = new Map();
  for (const word of frame?.words || []) if (word?.slot != null) map.set(Number(word.slot), word);
  if (!map.size && frame?.slots && typeof frame.slots === "object") {
    for (const [slot, bytes] of Object.entries(frame.slots)) {
      if (Array.isArray(bytes) && bytes.length >= 2) map.set(Number(slot), { firstByte: bytes[0], secondByte: bytes[1], slot: Number(slot) });
    }
  }
  return map;
}
function dataWords(frame) {
  const map = indexedWords(frame);
  const inspector = map.has(0);
  const frameT = Number(frame?.t_us);
  // SME-105 frames 12..15 omit IW1 (+5000 us), shifting sequential inspector
  // slots by 1. Use 2500 us CART slot timing when timestamps are present.
  if (Number.isFinite(frameT)) {
    const timedOut = [];
    let usedTiming = false;
    for (const word of frame?.words || []) {
      const wt = Number(word?.t_us);
      if (!Number.isFinite(wt) || word?.slot === 0) continue;
      usedTiming = true;
      const timedSlot = Math.round((wt - frameT) / 2500);
      if (timedSlot >= 3 && timedSlot <= 16) {
        timedOut.push({ slot: inspector ? timedSlot - 1 : timedSlot, column: timedSlot - 3, word });
      }
    }
    if (usedTiming) return timedOut.sort((a, b) => a.column - b.column);
  }
  const start = inspector ? 2 : 3; // CART IW2; IW1/status comes from cart-status.
  const out = [];
  for (let slot = start; slot <= 15; slot += 1) if (map.has(slot)) out.push({ slot, column: slot - start, word: map.get(slot) });
  return out;
}
function blocksOf(input) {
  if (Array.isArray(input)) return input.every((item) => Array.isArray(item?.frames)) ? input : [{ frames: input }];
  return input?.blocks || [];
}
function profileOffset(profile, frame, ordinal) {
  if (ordinal < 0 || ordinal >= 4) return null;
  if (profile === "DMR_REG") return frame >= 1 && frame <= 15 ? 0x10 + (frame - 1) * 4 + ordinal : null;
  if (["DMR_RAM0", "DMR_RAM1", "DMR_RAM2", "DMR_RAM3"].includes(profile)) {
    return frame >= 1 && frame <= 15 ? 0x01 + (frame - 1) * 4 + ordinal : null;
  }
  if (["MEM", "MEM_PARITY", "MEM_OFF0"].includes(profile)) return frame;
  return null;
}
function profileBase(profile, status) {
  if (profile === "DMR_REG") return { value: 0, evidence: "Base from profile DMR_REG" };
  if (profile === "DMR_RAM0") return { value: 0x80, evidence: "Base from profile DMR_RAM0" };
  if (profile === "DMR_RAM1") return { value: 0x100, evidence: "Base from profile DMR_RAM1" };
  if (profile === "DMR_RAM2") return { value: 0x140, evidence: "Base from profile DMR_RAM2" };
  if (profile === "DMR_RAM3") return { value: 0x180, evidence: "Base from profile DMR_RAM3" };
  if (status?.dmrBase != null) return { value: status.dmrBase, evidence: "Base from IW1" };
  return { value: null, evidence: "Base unknown" };
}

/** Decode parity-checked mode 22/24/27 raw bytes; no scaling or guessed labels. */
export function decodeDmrBlocks(input, profileName = null) {
  const profile = String(profileName || input?.profile || "").toUpperCase();
  const addressStats = new Map();
  const blockResults = [];
  for (const [blockIndex, block] of blocksOf(input).entries()) {
    const frames = block?.frames || [];
    const status = decodeStatusBlock(frames);
    const mode = status.currentMode;
    const base = profileBase(profile, status);
    const blockResult = { blockIndex, currentMode: mode, dmrBase: status.dmrBase, samples: 0, badParityCount: 0 };
    if (![0x22, 0x24, 0x27].includes(mode)) { blockResults.push(blockResult); continue; }
    for (const frame of frames) {
      const fid = frameId(frame);
      if (!Number.isInteger(fid) || fid < 0 || fid > 15) continue;
      const slots = dataWords(frame);
      slots.forEach(({ slot, column, word }) => {
        const first = valueOf(word), second = secondOf(word);
        if (!Number.isInteger(first) || !Number.isInteger(second)) return;
        const valid = parityOk(first, second);
        const offset = profileOffset(profile, fid, column);
        const resolved = base.value != null && offset != null;
        const address = resolved ? base.value + offset : `${fid}:${slot}`;
        const key = String(address);
        let stat = addressStats.get(key);
        if (!stat) {
          stat = { address, offset, frame: fid, slot, samples: 0, firstByte: null, lastByte: null,
            min: null, max: null, changed: false, uniqueValues: [], hex: null, dec: null, bin: null,
            badParityCount: 0, evidenceStatus: "Observed raw unscaled byte", baseEvidence: base.evidence };
          addressStats.set(key, stat);
        }
        if (!valid) { stat.badParityCount += 1; blockResult.badParityCount += 1; return; }
        const unique = new Set(stat.uniqueValues);
        unique.add(first);
        stat.uniqueValues = [...unique].sort((a, b) => a - b);
        stat.samples += 1; blockResult.samples += 1;
        if (stat.firstByte === null) stat.firstByte = first;
        stat.lastByte = first;
        stat.min = stat.min === null ? first : Math.min(stat.min, first);
        stat.max = stat.max === null ? first : Math.max(stat.max, first);
        stat.changed = stat.uniqueValues.length > 1;
        stat.hex = hex(first); stat.dec = first; stat.bin = first.toString(2).padStart(8, "0");
      });
    }
    blockResults.push(blockResult);
  }
  return { profile: PROFILES.has(profile) ? profile : (profile || null), blocks: blockResults,
    values: [...addressStats.values()], evidenceStatus: "Observed raw unscaled byte; no sensor names inferred" };
}

/** Extract nonzero, parity-valid PID indices from reconstructed mode-23 blocks. */
export function decodePidMapBlocks(input) {
  const found = new Map();
  for (const block of blocksOf(input)) {
    const frames = block?.frames || [];
    const status = decodeStatusBlock(frames);
    if (status.currentMode !== 0x23 && !["235E", "005E", "004E"].includes(status.dps.commandWord)) continue;
    for (const frame of frames) {
      const fid = frameId(frame);
      if (!Number.isInteger(fid) || fid < 0 || fid > 15) continue;
      for (const { slot, word } of dataWords(frame)) {
        const pid = valueOf(word), second = secondOf(word);
        if (!Number.isInteger(pid) || !Number.isInteger(second) || pid === 0 || !parityOk(pid, second)) continue;
        const item = found.get(pid) || { pid, hex: hex(pid), slots: [], status: null };
        item.slots.push({ frame: fid, slot });
        item.status = LIVE.has(pid) ? "known_in_live" : Object.hasOwn(PIDS, pid) ? "known_in_dictionary_only" : "undiscovered_on_sme105";
        found.set(pid, item);
      }
    }
  }
  return { pids: [...found.values()].sort((a, b) => a.pid - b.pid),
    slotLayoutPreserved: true, evidenceStatus: "Observed parity-valid nonzero PID index; dictionary status is not discovery evidence" };
}

/** Candidate 10-bit Intel 8061 A/D preview for even/odd byte pairs in 0x0100..0x013F. */
export function decodeAdPairs(dmrValues) {
  const entries = Array.isArray(dmrValues) ? dmrValues : (dmrValues?.values || []);
  const byAddr = new Map();
  for (const item of entries) {
    if (Number.isInteger(item?.address) && item.address >= 0x0100 && item.address <= 0x013F) {
      byAddr.set(item.address, item);
    }
  }
  const evidenceStatus = "Candidate 10-bit 8061 A/D interpretation — unverified";
  const pairs = [];
  for (let addr = 0x0100; addr <= 0x013E; addr += 2) {
    const loEntry = byAddr.get(addr);
    const hiEntry = byAddr.get(addr + 1);
    const lo = loEntry?.lastByte ?? loEntry?.firstByte;
    const hi = hiEntry?.lastByte ?? hiEntry?.firstByte;
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) continue;
    const count10 = ((hi & 0xFF) << 2) | ((lo & 0xFF) >> 6);
    const volts = (count10 * 5.0) / 1024;
    const correlationLabel = SME105_AD_LABELS[addr] || "Unverified candidate";
    pairs.push({
      address: addr,
      highAddress: addr + 1,
      hexAddress: `0x${hex(addr, 4)}..0x${hex(addr + 1, 4)}`,
      lo: lo & 0xFF,
      hi: hi & 0xFF,
      count10,
      volts,
      lowBitsZero: (lo & 0x3F) === 0,
      changed: Boolean(loEntry?.changed || hiEntry?.changed),
      correlationLabel,
      evidenceStatus: SME105_AD_LABELS[addr] || evidenceStatus,
    });
  }
  return { pairs, evidenceStatus };
}

/** Decode mode-21H 12-bit slots for PID_SCAN_1..5 and PID_SCAN_NEW (0x01..0xFF). */
export function decodePidScanBlocks(input, profileName = null) {
  const profile = String(profileName || input?.profile || "").toUpperCase();
  const isNewScan = profile === "PID_SCAN_NEW";
  const basePid = PID_SCAN_BASES[profile] ?? null;
  const knownProfile = isNewScan || basePid != null;
  const blocks = blocksOf(input);
  let mapLoadSeen = false;
  let unboundBlocks = 0;
  const stats = new Map();
  const blockResults = [];
  for (const [blockIndex, block] of blocks.entries()) {
    const frames = block?.frames || [];
    const status = decodeStatusBlock(frames);
    const mode = status.currentMode;
    if (mode === 0x41) mapLoadSeen = true;
    if (mode == null) mapLoadSeen = false;
    if (mode === 0x21 && !mapLoadSeen) unboundBlocks++;
    const blockResult = { blockIndex, currentMode: mode, samples: 0, badParityCount: 0 };
    if (!knownProfile || mode !== 0x21 || !mapLoadSeen) {
      blockResults.push(blockResult);
      continue;
    }
    for (const frame of frames) {
      const fid = frameId(frame);
      if (!Number.isInteger(fid) || fid < 1 || fid > 15) continue;
      for (const { column, word } of dataWords(frame)) {
        if (column < 0 || column >= 4) continue;
        const slotIndex = (fid - 1) * 4 + column;
        const pid = isNewScan
          ? (slotIndex < PID_SCAN_NEW_LIST.length ? PID_SCAN_NEW_LIST[slotIndex] : 0x100)
          : (basePid + slotIndex);
        if (pid > 0xFF) continue;
        const first = valueOf(word), second = secondOf(word);
        if (!Number.isInteger(first) || !Number.isInteger(second)) continue;
        if (!parityOk(first, second)) {
          blockResult.badParityCount += 1;
          continue;
        }
        const raw = ((second & 0x0F) << 8) | (first & 0xFF);
        let item = stats.get(pid);
        if (!item) {
          const inLive = LIVE.has(pid);
          const knownName = Object.hasOwn(PIDS, pid) ? PIDS[pid][0] : null;
          const pidStatus = inLive ? "known_in_live" : knownName ? "known_in_dictionary_only" : "undiscovered_on_sme105";
          item = {
            pid,
            hex: hex(pid),
            samples: 0,
            firstRaw: raw,
            lastRaw: raw,
            minRaw: raw,
            maxRaw: raw,
            nonZero: false,
            changed: false,
            knownName,
            inLive,
            status: pidStatus,
          };
          stats.set(pid, item);
        }
        item.samples += 1;
        blockResult.samples += 1;
        item.lastRaw = raw;
        if (raw < item.minRaw) item.minRaw = raw;
        if (raw > item.maxRaw) item.maxRaw = raw;
        if (raw !== 0) item.nonZero = true;
        item.changed = item.minRaw !== item.maxRaw;
      }
    }
    blockResults.push(blockResult);
  }
  const pids = [...stats.values()].sort((a, b) => a.pid - b.pid);
  return {
    profile: knownProfile ? profile : (profile || null),
    blocks: blockResults,
    pids,
    unboundBlocks,
    nonZeroPids: pids.filter((item) => item.nonZero),
    newNonZeroPids: pids.filter((item) => item.nonZero && !item.inLive),
    evidenceStatus: "Observed raw 12-bit mode-21H slots; unknown PIDs are unscaled",
  };
}
