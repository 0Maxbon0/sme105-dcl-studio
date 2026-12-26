/** Incremental CART word / frame / block decoder. */

import { SMART_MAP, DASH_MAP, PIDS, pyRoundDiv, scaleWord } from "./pids.js";

export const SLOT_US = 2500;
export const WORD_GAP_US = 1300;

export function parityOk(b0, b1) {
  return ((b0 & 15) ^ (b0 >> 4) ^ (b1 & 15) ^ 0x0a) === (b1 >> 4);
}

export function wordData(b0, b1) {
  return ((b1 & 0x0f) << 8) | b0;
}

export function formatCode(data) {
  return data.toString(16).toUpperCase().padStart(3, "0");
}

export function createCartDecoder(pidSet = null, { onSample = null, onBlock = null, historyLimit = Infinity } = {}) {
  const immediate = pidSet === DASH_MAP || pidSet === SMART_MAP;
  let lastWireTime = null, unwrappedTime = 0;
  const dec = {
    pending: [],
    prev: null,
    frame: null,
    block: [],
    mode: null,
    t0: null,
    codes: [],
    evidence: [],
    codeSeen: new Set(),
    codeCounts: {},
    frame7Counts: {},
    codeParityRejects: 0,
    rom: null,
    frame7First: null,
    frame7Last: null,
    selfTestComplete: false,
    blocks25: 0,
    completeBlocks25: 0,
    completeBlocks26: 0,
    blocks26: 0,
    frameCount: 0,
    parityRejects: 0,
    rows: [],
    totalRows: 0,
    pids: {},
    mem: {},
    pidSet,
    mapLoadSeen: false,
    closed: false,
  };

  function closeFrame(fr) {
    if (dec.block.length && fr.fid <= dec.block[dec.block.length - 1].fid) {
      emitBlock(dec.block);
      dec.block = [];
    }
    dec.block.push(fr);
    dec.frameCount += 1;
    emitPid(fr);
  }

  function emitBlock(block) {
    let mode = null;
    let low = null;
    let high = null;
    for (const fr of block) {
      const word = fr.slots[2];
      if (!word) continue;
      if (fr.fid === 4 && parityOk(...word)) mode = word[0];
      if (mode === 0x25 && fr.fid === 7 && parityOk(...word)) {
        const phaseKey = word.map(b => b.toString(16).padStart(2, "0")).join("").toUpperCase();
        dec.frame7Counts[phaseKey] = (dec.frame7Counts[phaseKey] || 0) + 1;
        if (dec.frame7First === null) dec.frame7First = word[0];
        if (dec.frame7Last !== word[0] && parityOk(...word)) dec.evidence.push({
          type: word[0] & 0x40 ? "RESULT_PHASE" : "SELF_TEST_PHASE", mode, frame: 7, slot: 2,
          rawBytes: [...word], rxTimeUs: fr.slotTimes[2], receivedAt: fr.slotUtc[2], frameReceivedAt: fr.receivedAt, previous: dec.frame7Last,
          interpretation: "General response phase only; no authenticated operator cue", source: "bridge",
        });
        dec.frame7Last = word[0];
        if (word[0] & 0x40) dec.selfTestComplete = true;
      }
      if (fr.fid === 10) low = word[0];
      if (fr.fid === 11) high = word[0];
    }
    if (low !== null && high !== null) dec.rom = { low, high };
    const complete = block.length === 16 && block.every((frame, i) => frame.fid === i);
    if (complete && mode === 0x25) ++dec.completeBlocks25;
    if (complete && mode === 0x26) ++dec.completeBlocks26;
    if (onBlock) onBlock(block);
    if (mode === 0x25) dec.blocks25 += 1;
    if (mode === 0x26) dec.blocks26 += 1;
    if (mode === 0x22) {
      for (const fr of block) {
        const word = fr.slots[3];
        if (!word || !parityOk(word[0], word[1])) continue;
        dec.mem[fr.fid] = word[0];
      }
    }
    if (mode !== 0x25 && mode !== 0x26) return;
    for (const fr of block) {
      const slots = Object.keys(fr.slots).map(Number).sort((a, b) => a - b);
      for (const slot of slots) {
        if (slot < 3) continue;
        const [b0, b1] = fr.slots[slot];
        if (!parityOk(b0, b1)) {
          dec.codeParityRejects += 1;
          continue;
        }
        const code = formatCode(wordData(b0, b1));
        dec.codeCounts[`${mode}:${code}`] = (dec.codeCounts[`${mode}:${code}`] || 0) + 1;
        if (dec.codeSeen.has(`${mode}:${code}`)) continue;
        dec.codeSeen.add(`${mode}:${code}`);
        dec.codes.push({
          code,
          mode,
          frame: fr.fid,
          slot,
          rawBytes: [b0, b1],
          rawData: wordData(b0, b1),
          rxTimeUs: fr.slotTimes[slot],
          receivedAt: fr.slotUtc[slot],
          frameTimeUs: fr.t,
          frameReceivedAt: fr.receivedAt,
        });
        dec.evidence.push({ type: "DTC", ...dec.codes.at(-1), source: "bridge", authenticatedOperatorCue: false });
      }
    }
  }

  function emitPid(fr, onlyColumn = null) {
    if (dec.t0 === null) dec.t0 = fr.t;
    if (fr.fid === 4 && !fr.modeChecked) {
      fr.modeChecked = true;
      const status = fr.slots[2];
      if (!status || !parityOk(...status)) {
        if (status) dec.parityRejects++;
        dec.mode = null;
        dec.mapLoadSeen = false;
        return;
      }
      dec.mode = status[0];
      if (dec.mode === 0x41) dec.mapLoadSeen = true;
    }
    if (dec.mode !== 0x21 || fr.fid === 0 || !dec.pidSet) return;
    // A reconnect can first see an old map's mode-21 stream. A multi-slot
    // recording must witness its map-loading phase before interpreting data.
    if (Array.isArray(dec.pidSet[0]) && !dec.mapLoadSeen) return;
    const assigned = dec.pidSet[fr.fid];
    const pids = Array.isArray(assigned) ? assigned : [assigned];
    for (const [column, pid] of pids.entries()) {
      const word = fr.slots[3 + column];
      if (onlyColumn !== null && column !== onlyColumn) continue;
      if (immediate && (fr.emitted & (1 << column))) continue;
      if (!pid || !word || !PIDS[pid]) continue;
      if (immediate) fr.emitted = (fr.emitted || 0) | (1 << column);
      if (!parityOk(word[0], word[1])) {
        dec.parityRejects += 1;
        continue;
      }
      const raw = wordData(word[0], word[1]);
      const scaled = scaleWord(pid, raw);
      const sample = {
        t: (fr.t - dec.t0 + column * SLOT_US) / 1e6,
        name: scaled.name, unit: scaled.unit, raw, value: scaled.value,
      };
      // Preserve arrival of the actual PID word, not the later frame
      // that caused the decoder to emit it. This also exposes WebView lag.
      if (Number.isFinite(fr.slotUtc[3 + column])) sample.receivedAt = fr.slotUtc[3 + column];
      if (fr.recovered) sample.recovered = true;
      dec.rows.push(sample);
      dec.totalRows += 1;
      let series = dec.pids[scaled.name];
      if (!series) {
        series = { name: scaled.name, unit: scaled.unit, pid, samples: [] };
        dec.pids[scaled.name] = series;
      }
      series.samples.push(sample);
      const summary = series.summary;
      series.summary = summary ? {
        ...summary, n: summary.n + 1, min: Math.min(summary.min, sample.value),
        max: Math.max(summary.max, sample.value), last: sample.value, rawLast: sample.raw,
      } : { n: 1, first: sample.value, min: sample.value, max: sample.value, last: sample.value, rawLast: sample.raw };
      if (onSample) onSample(sample);
      if (series.samples.length > historyLimit) series.samples.splice(0, series.samples.length - historyLimit);
      if (dec.rows.length > historyLimit * 39) dec.rows.splice(0, dec.rows.length - historyLimit * 39);
    }
  }

  function processPair(w, nxt) {
    const sync = w.length === 2 && w[0].b === 0 && w[1].b === 0
      && (!dec.frame || w[0].t - dec.frame.t >= 4000)
      && nxt.length === 2 && parityOk(nxt[0].b, nxt[1].b);
    if (sync) {
      if (dec.frame) closeFrame(dec.frame);
      dec.frame = {
        t: w[0].t,
        receivedAt: w[0].receivedAt,
        recovered: w.some(byte => byte.recovered) || nxt.some(byte => byte.recovered),
        fid: nxt[1].b & 15,
        idb0: nxt[0].b,
        slots: {},
        slotTimes: {},
        slotUtc: {},
      };
      return;
    }
    if (dec.frame && w.length === 2) {
      const slot = pyRoundDiv(w[0].t - dec.frame.t, SLOT_US);
      if (dec.frame.slots[slot] === undefined) {
        dec.frame.slots[slot] = [w[0].b, w[1].b];
        if (w.some(byte => byte.recovered)) dec.frame.recovered = true;
        dec.frame.slotTimes[slot] = w[0].t;
        dec.frame.slotUtc[slot] = w[0].receivedAt;
        if (immediate && slot >= 3 && slot <= 5) emitPid(dec.frame, slot - 3);
      }
    }
  }

  function onWord(word) {
    if (dec.prev) processPair(dec.prev, word);
    // Only the 00 00 sync candidate needs the next word for validation.
    // On DASH publish a complete, parity-checked word immediately; every
    // other profile keeps its original lookahead / closeFrame behavior.
    if (immediate && !(word.length === 2 && word[0].b === 0 && word[1].b === 0)) {
      dec.prev = null;
      processPair(word, []);
    } else dec.prev = word;
  }

  return {
    // After a byte gap, wait for a fresh frame and mode status. No byte
    // from before the gap may supply half a word to the next frame.
    discontinuity() {
      dec.pending = [];
      dec.prev = dec.frame = dec.mode = null;
      dec.block = [];
    },
    pushRx(t, b, receivedAt = null, recovered = false) {
      if (dec.closed) return;
      // The wire clock is uint32 microseconds (~71.6 minutes per wrap).
      // Preserve monotonic sample times across multiple wraps during a trip.
      if (lastWireTime === null) unwrappedTime = t;
      else {
        const delta = (t - lastWireTime) >>> 0;
        if (delta > 0x7fffffff) throw new Error("RX timestamps reversed");
        unwrappedTime += delta;
      }
      lastWireTime = t;
      t = unwrappedTime;
      const pending = dec.pending;
      if (pending.length && t - pending[pending.length - 1].t <= WORD_GAP_US && pending.length < 2) {
        pending.push({ t, b, receivedAt, recovered });
        if (immediate) { dec.pending = []; onWord(pending); }
        return;
      }
      if (pending.length) onWord(pending);
      dec.pending = [{ t, b, receivedAt, recovered }];
    },
    finish() {
      if (dec.closed) return dec;
      if (dec.pending.length) {
        const word = dec.pending;
        dec.pending = [];
        onWord(word);
      }
      if (dec.frame) {
        const fr = dec.frame;
        dec.frame = null;
        closeFrame(fr);
      }
      if (dec.block.length) {
        emitBlock(dec.block);
        dec.block = [];
      }
      dec.closed = true;
      return dec;
    },
    snapshot() {
      return dec;
    },
  };
}
