/** Pure CART IW1 status decode. No transport, serial, or vehicle I/O.

LHBH1 ch.13 writes status in IW1 of frames 4..B after a DIAGMODE in 00H..7FH:
frame 4 current mode, 5 next mode, 6/7 DCL flag low/high, 8/9 DMR base
low/high, A/B ROM calibration ID low/high, C..F idle. Bit 14 of the 16-bit
flag word is self-test complete. The register initializes to BC1FH.

Frame-inspector reconstruction stores the ID word as IW0 (slot 0) and the
first information word as IW1 (slot 1). Timed cart.js / decode_live_pids
slots number the ID word as slot 1 and IW1 as slot 2; both are accepted.

Each information word is 12 data bits (bits 0-7 in the first byte, bits 8-11
in the low nibble) plus a 4-bit vertical parity nibble
(lo ^ hi ^ data nibble ^ 0xA). Status fields in LHBH1 are bytes, so the
decoded byte is the first byte. Low/high frame order follows LHBH1 and is
not independently proven for every SME-105 field; both 16-bit assemblies are
returned when they differ. A parity failure discards that word.
*/

const STATUS_IDS = Object.freeze({
  4: "currentMode",
  5: "nextMode",
  6: "dclFlagsLow",
  7: "dclFlagsHigh",
  8: "dmrBaseLow",
  9: "dmrBaseHigh",
  0xA: "romIdLow",
  0xB: "romIdHigh",
});

/** LHBH1 13-9 power-up value of the 16-bit DCL error/flag register. */
export const LHBH1_FLAG_INIT = 0xBC1F;

const PERIOD_NOMINALS_MS = Object.freeze([10, 15, 17.5, 22.5, 42.5]);

export function parityOk(first, second) {
  return ((first & 15) ^ (first >> 4) ^ (second & 15) ^ 0x0A) === (second >> 4);
}

/** 12-bit data, bits 0-7 from the first byte and bits 8-11 from the low nibble. */
export function data12(first, second) {
  return ((second & 0x0F) << 8) | (first & 0xFF);
}

export function encodeStatusByte(byte, dataNibble = 0) {
  const value = byte & 0xFF;
  const nibble = dataNibble & 0x0F;
  const parity = ((value >> 4) ^ (value & 0x0F) ^ nibble ^ 0x0A) & 0x0F;
  return { firstByte: value, secondByte: ((parity << 4) | nibble) & 0xFF };
}

function hexByte(value) {
  return (value & 0xFF).toString(16).toUpperCase().padStart(2, "0");
}

function hex4(value) {
  return (value & 0xFFFF).toString(16).toUpperCase().padStart(4, "0");
}

function frameIdOf(frame) {
  const id = Number(frame?.frameId ?? frame?.id ?? frame?.fid);
  return Number.isInteger(id) ? id : null;
}

function wordBytes(word) {
  if (!word) return null;
  const first = word.firstByte ?? word.first ?? word.rawBytes?.[0];
  const second = word.secondByte ?? word.second ?? word.rawBytes?.[1];
  if (!Number.isInteger(first) || !Number.isInteger(second)) return null;
  return { first: first & 0xFF, second: second & 0xFF };
}

/** IW1 of a reconstructed frame. Slot 0 present means inspector numbering. */
export function iw1Word(frame) {
  const words = frame?.words;
  if (Array.isArray(words) && words.length) {
    const bySlot = new Map();
    for (const word of words) {
      if (word && word.slot !== undefined && word.slot !== null) bySlot.set(Number(word.slot), word);
    }
    if (bySlot.has(0)) return bySlot.get(1) || null;
    const slot1 = bySlot.get(1);
    const slot2 = bySlot.get(2);
    const id = frameIdOf(frame);
    const slot1Bytes = wordBytes(slot1);
    if (slot2 && slot1Bytes && id !== null && (slot1Bytes.second & 0x0F) === (id & 0x0F) && parityOk(slot1Bytes.first, slot1Bytes.second)) {
      return slot2;
    }
    return words.find((word) => word?.slotName === "IW1") || slot1 || null;
  }
  const slots = frame?.slots;
  if (slots && typeof slots === "object") {
    const timed = slots[2] ?? slots["2"];
    if (Array.isArray(timed) && timed.length >= 2) {
      return { slot: 2, slotName: "IW1", firstByte: timed[0], secondByte: timed[1], t_us: frame.t_us ?? null };
    }
  }
  return null;
}

function readIw1(frame) {
  const word = iw1Word(frame);
  const raw = wordBytes(word);
  if (!raw) return { present: false, parityValid: false, byte: null, t_us: frame?.t_us ?? null };
  const valid = parityOk(raw.first, raw.second);
  return {
    present: true,
    parityValid: valid,
    firstByte: raw.first,
    secondByte: raw.second,
    data12: data12(raw.first, raw.second),
    upperNibble: raw.second & 0x0F,
    hex: `${hexByte(raw.first)}${hexByte(raw.second)}`,
    byte: valid ? raw.first : null,
    t_us: word?.t_us ?? frame?.t_us ?? null,
  };
}

function assemble(low, high) {
  if (!low?.parityValid || !high?.parityValid) return { lhbh1: null, swapped: null, ambiguous: null };
  const lhbh1 = ((high.firstByte << 8) | low.firstByte) & 0xFFFF;
  const swapped = ((low.firstByte << 8) | high.firstByte) & 0xFFFF;
  return { lhbh1, swapped, ambiguous: lhbh1 !== swapped };
}

/** Decode IW1 status fields from the frames of one CART block. */
export function decodeStatusBlock(frames) {
  const byId = new Map();
  for (const frame of frames || []) {
    const id = frameIdOf(frame);
    if (id === null || id < 0 || id > 15 || byId.has(id)) continue;
    byId.set(id, frame);
  }
  const fields = {};
  let parityValidStatusWords = 0;
  let parityInvalidStatusWords = 0;
  let missingStatusWords = 0;
  for (const [id, name] of Object.entries(STATUS_IDS)) {
    const read = byId.has(Number(id)) ? readIw1(byId.get(Number(id))) : { present: false, parityValid: false, byte: null, t_us: null };
    fields[name] = read;
    if (!read.present) missingStatusWords += 1;
    else if (read.parityValid) parityValidStatusWords += 1;
    else parityInvalidStatusWords += 1;
  }
  const flags = assemble(fields.dclFlagsLow, fields.dclFlagsHigh);
  const dmr = assemble(fields.dmrBaseLow, fields.dmrBaseHigh);
  const rom = assemble(fields.romIdLow, fields.romIdHigh);
  const dps = [0, 1, 2, 3].map((id) => (byId.has(id) ? readIw1(byId.get(id)) : { present: false, parityValid: false, hex: null, data12: null, byte: null, t_us: null }));
  const echoWord = dps[2];
  const envelope = dps[0].hex === "01B0" && dps[1].hex === "FF5F" && echoWord.present;
  // Idle is a 12-bit field of all ones (LHBH1). Frame 1 is defined as FFF for module-offline.
  const idleOrBad = dps.some((word, index) => {
    if (!word.present || !word.parityValid) return true;
    return index !== 1 && word.data12 === 0xFFF;
  });
  return {
    currentMode: fields.currentMode.byte,
    nextMode: fields.nextMode.byte,
    currentModeTime: fields.currentMode.t_us,
    nextModeTime: fields.nextMode.t_us,
    dclFlags: flags.lhbh1,
    dclFlagsSwapped: flags.swapped,
    flagsAmbiguous: flags.ambiguous,
    selfTestComplete: flags.lhbh1 === null ? null : Boolean((flags.lhbh1 >> 14) & 1),
    selfTestCompleteSwapped: flags.swapped === null ? null : Boolean((flags.swapped >> 14) & 1),
    dmrBase: dmr.lhbh1,
    dmrBaseSwapped: dmr.swapped,
    dmrAmbiguous: dmr.ambiguous,
    romId: rom.lhbh1,
    romIdSwapped: rom.swapped,
    romAmbiguous: rom.ambiguous,
    upperNibbleNonZero: Object.values(fields).some((field) => field.present && field.parityValid && field.upperNibble !== 0),
    fields,
    parityValidStatusWords,
    parityInvalidStatusWords,
    missingStatusWords,
    dps: {
      words: dps.map((word) => word.hex || null),
      commandWord: envelope ? echoWord.hex : null,
      commandMode: envelope && echoWord.parityValid ? echoWord.byte : null,
      lengthNibble: envelope && echoWord.parityValid ? echoWord.upperNibble : null,
      parityValid: envelope && dps.every((word) => word.parityValid),
      discarded: envelope ? idleOrBad : false,
      t_us: echoWord.t_us,
    },
  };
}

/** Split a reconstructed frame list into CART blocks. Does not mutate frames. */
export function groupStatusBlocks(frames) {
  const blocks = [];
  let current = null;
  const finish = () => {
    if (current?.frames.length) blocks.push(current);
    current = null;
  };
  for (const frame of frames || []) {
    const id = frameIdOf(frame);
    if (id === null || id < 0 || id > 15) continue;
    const prev = current?.frames.length ? frameIdOf(current.frames.at(-1)) : null;
    if (!current || id === 0 || (prev !== null && id <= prev)) {
      finish();
      current = { frames: [], startUs: frame.t_us ?? null };
    }
    current.frames.push(frame);
    if (current.startUs === null && frame.t_us != null) current.startUs = frame.t_us;
    if (id === 15) finish();
  }
  finish();
  return blocks;
}

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function nominalPeriodMs(periodUs) {
  if (!Number.isFinite(periodUs)) return null;
  const ms = periodUs / 1000;
  let best = null;
  for (const nominal of PERIOD_NOMINALS_MS) {
    const tolerance = nominal >= 40 ? 1.5 : 1;
    if (Math.abs(ms - nominal) <= tolerance && (best === null || Math.abs(ms - nominal) < Math.abs(ms - best))) best = nominal;
  }
  return best;
}

function tally(items) {
  const counts = new Map();
  for (const item of items) {
    if (item === null || item === undefined) continue;
    counts.set(item, (counts.get(item) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([value, count]) => ({ value, count }));
}

function majority(items) {
  const ranked = tally(items);
  return ranked.length ? ranked[0] : { value: null, count: 0 };
}

function isComplete(frames) {
  return frames.length === 16 && frames.every((frame, index) => frameIdOf(frame) === index);
}

function blockTime(block) {
  return block.currentModeTime ?? block.startUs ?? null;
}

function commandMode(word) {
  const hex = String(word || "").replace(/[^0-9a-f]/gi, "").toUpperCase();
  if (hex.length < 2) return null;
  return Number.parseInt(hex.slice(0, 2), 16);
}

/**
 * Per-capture status summary.
 * commands: [{word, t_us|null, source}]. Acceptance is current DIAGMODE
 * (frame 4 byte) equal to the command word's first byte, on a block at or
 * after t_us. weak is set when that mode was already present before t_us.
 */
export function summarizeCartStatus(frames, { commands = [] } = {}) {
  const grouped = groupStatusBlocks(frames);
  const blocks = grouped.map((group, index) => {
    const decoded = decodeStatusBlock(group.frames);
    const periods = group.frames.map((frame) => Number(frame.periodUs)).filter((period) => Number.isFinite(period) && period > 0);
    const medianPeriodUs = median(periods);
    return {
      index,
      startUs: group.startUs,
      frameCount: group.frames.length,
      complete: isComplete(group.frames),
      medianPeriodUs,
      nominalMs: nominalPeriodMs(medianPeriodUs),
      ...decoded,
    };
  });
  const parityValidStatusWords = blocks.reduce((sum, block) => sum + block.parityValidStatusWords, 0);
  const parityInvalidStatusWords = blocks.reduce((sum, block) => sum + block.parityInvalidStatusWords, 0);
  const collapsedModes = [];
  for (const block of blocks) {
    if (block.currentMode === null) continue;
    if (collapsedModes.at(-1) !== block.currentMode) collapsedModes.push(block.currentMode);
  }
  const romPairs = blocks.filter((block) => block.romId !== null);
  const romMajority = majority(romPairs.map((block) => block.romId));
  const romSwappedMajority = majority(romPairs.map((block) => block.romIdSwapped));
  const dmrPairs = blocks.filter((block) => block.dmrBase !== null);
  const flagPairs = blocks.filter((block) => block.dclFlags !== null);
  const evaluated = (commands || []).map((command) => {
    const mode = commandMode(command.word);
    const t = command.t_us == null ? null : Number(command.t_us);
    const after = blocks.filter((block) => t === null || (blockTime(block) !== null && blockTime(block) >= t));
    const before = t === null ? [] : blocks.filter((block) => blockTime(block) !== null && blockTime(block) < t);
    const matched = after.filter((block) => mode !== null && block.currentMode === mode);
    const nextMatched = after.filter((block) => mode !== null && block.nextMode === mode);
    const already = before.some((block) => block.currentMode === mode);
    return {
      word: String(command.word || "").toUpperCase(),
      source: command.source || null,
      mode,
      t_us: t,
      accepted: matched.length > 0,
      nextModeMatched: nextMatched.length > 0,
      weak: matched.length > 0 && already,
      matchCount: matched.length,
      nextMatchCount: nextMatched.length,
    };
  });
  const echoes = blocks.filter((block) => block.dps.commandWord).map((block) => ({
    blockIndex: block.index,
    t_us: block.dps.t_us,
    word: block.dps.commandWord,
    mode: block.dps.commandMode,
    parityValid: block.dps.parityValid,
    discarded: block.dps.discarded,
    words: block.dps.words,
  }));
  let align = "ok";
  if (!blocks.length) align = "no reconstructed CART blocks";
  else if (parityValidStatusWords === 0 && parityInvalidStatusWords === 0) align = "frames aligned but IW1 absent on status frames 4-B";
  else if (parityValidStatusWords === 0) align = "status IW1 present but every word failed vertical parity";
  const latest = [...blocks].reverse().find((block) => block.parityValidStatusWords > 0) || null;
  const selfTestKnown = blocks.filter((block) => block.selfTestComplete !== null);
  return {
    decodable: parityValidStatusWords > 0,
    blockCount: blocks.length,
    completeBlockCount: blocks.filter((block) => block.complete).length,
    parityValidStatusWords,
    parityInvalidStatusWords,
    collapsedModes,
    modeTransitions: blocks.filter((block) => block.currentMode !== null).map((block) => ({
      blockIndex: block.index,
      t_us: block.currentModeTime,
      currentMode: block.currentMode,
      nextMode: block.nextMode,
    })),
    rom: {
      lhbh1Majority: romMajority.value,
      lhbh1Count: romMajority.count,
      swappedMajority: romSwappedMajority.value,
      swappedCount: romSwappedMajority.count,
      parityValidPairs: romPairs.length,
      candidates: tally(romPairs.map((block) => block.romId)),
      swappedCandidates: tally(romPairs.map((block) => block.romIdSwapped)),
      ambiguous: romPairs.some((block) => block.romAmbiguous),
      lowBytes: tally(blocks.map((block) => block.fields.romIdLow.byte)),
      highBytes: tally(blocks.map((block) => block.fields.romIdHigh.byte)),
    },
    dmr: {
      lhbh1Majority: majority(dmrPairs.map((block) => block.dmrBase)).value,
      candidates: tally(dmrPairs.map((block) => block.dmrBase)),
      swappedCandidates: tally(dmrPairs.map((block) => block.dmrBaseSwapped)),
      parityValidPairs: dmrPairs.length,
      ambiguous: dmrPairs.some((block) => block.dmrAmbiguous),
    },
    flags: {
      lhbh1Majority: majority(flagPairs.map((block) => block.dclFlags)).value,
      candidates: tally(flagPairs.map((block) => block.dclFlags)),
      swappedCandidates: tally(flagPairs.map((block) => block.dclFlagsSwapped)),
      parityValidPairs: flagPairs.length,
      powerUpCount: flagPairs.filter((block) => block.dclFlags === LHBH1_FLAG_INIT).length,
      selfTestCompleteCount: selfTestKnown.filter((block) => block.selfTestComplete).length,
      selfTestClearCount: selfTestKnown.filter((block) => block.selfTestComplete === false).length,
      ambiguous: flagPairs.some((block) => block.flagsAmbiguous),
    },
    periods: tally(blocks.map((block) => block.nominalMs).filter((value) => value !== null)),
    commands: evaluated,
    echoes,
    align,
    latest,
    blocks,
  };
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}

function modeText(value) {
  return value === null || value === undefined ? "—" : hexByte(value);
}

/** Compact inspector panel. Empty when no parity-valid IW1 status word exists. */
export function formatEcuStatusPanel(frames) {
  const summary = summarizeCartStatus(frames);
  if (!summary.decodable) return "";
  const latest = summary.latest;
  const flagText = latest.dclFlags === null ? "—" : hex4(latest.dclFlags);
  const selfTest = latest.selfTestComplete === null ? "" : latest.selfTestComplete ? " · self-test complete" : " · self-test complete bit clear";
  const dmr = latest.dmrBase === null ? "—" : hex4(latest.dmrBase);
  const rom = latest.romId === null ? "—" : hex4(latest.romId);
  const modes = summary.collapsedModes.length ? summary.collapsedModes.map((mode) => hexByte(mode)).join(" → ") : "—";
  const romPairs = summary.rom.parityValidPairs;
  const romNote = summary.rom.lhbh1Majority === null ? "" : ` ROM ${hex4(summary.rom.lhbh1Majority)} in ${summary.rom.lhbh1Count}/${romPairs} parity-valid pairs.`;
  const selfNote = summary.flags.selfTestCompleteCount + summary.flags.selfTestClearCount
    ? ` Self-test complete in ${summary.flags.selfTestCompleteCount}/${summary.flags.selfTestCompleteCount + summary.flags.selfTestClearCount} flag pairs.`
    : "";
  const swappedFlags = latest.dclFlagsSwapped === null ? "—" : hex4(latest.dclFlagsSwapped);
  const swappedDmr = latest.dmrBaseSwapped === null ? "—" : hex4(latest.dmrBaseSwapped);
  const swappedRom = latest.romIdSwapped === null ? "—" : hex4(latest.romIdSwapped);
  const style = "margin:0 0 8px;padding:8px;border:1px solid #ccd3dc;border-radius:8px;overflow-wrap:anywhere";
  return `<section class="ecu-status-iw1" data-ecu-status="iw1" aria-label="ECU status (IW1)" style="${style}"><strong>ECU status (IW1)</strong><div>Current ${escapeHtml(modeText(latest.currentMode))} · next ${escapeHtml(modeText(latest.nextMode))} · flags ${escapeHtml(flagText)}${escapeHtml(selfTest)} · DMR base ${escapeHtml(dmr)} · ROM ID ${escapeHtml(rom)}</div><div>Modes ${escapeHtml(modes)}.${escapeHtml(romNote)}${escapeHtml(selfNote)} Blocks ${summary.blockCount} · parity-valid status words ${summary.parityValidStatusWords}.</div><small>Low/high byte order follows LHBH1 (frames 6/8/A low, 7/9/B high) and is unverified on SME-105. Swapped flags ${escapeHtml(swappedFlags)} · DMR ${escapeHtml(swappedDmr)} · ROM ${escapeHtml(swappedRom)}.</small></section>`;
}
