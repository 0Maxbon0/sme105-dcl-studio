/** Offline DMR/PID-map value decoder over already reconstructed CART blocks. */
import { decodeStatusBlock, parityOk } from "./cart-status.js";
import { ALL_LIVE_PIDS, PIDS } from "./pids.js";

const PROFILES = new Set(["MEM_PARITY", "MEM", "MEM_OFF0", "DMR", "DMR_REG", "DMR_RAM0", "DMR_RAM1", "DMRMAP", "BOTH"]);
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
  if (profile === "DMR_REG") return 0x10 + Math.max(0, frame - 1) * 4 + ordinal;
  if (["DMR_RAM0", "DMR_RAM1"].includes(profile)) return 0x01 + Math.max(0, frame - 1) * 4 + ordinal;
  if (["MEM", "MEM_PARITY", "MEM_OFF0"].includes(profile)) return frame;
  return null;
}
function profileBase(profile, status) {
  if (profile === "DMR_REG") return { value: 0, evidence: "Base from profile DMR_REG" };
  if (profile === "DMR_RAM0") return { value: 0x80, evidence: "Base from profile DMR_RAM0" };
  if (profile === "DMR_RAM1") return { value: 0x100, evidence: "Base from profile DMR_RAM1" };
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
