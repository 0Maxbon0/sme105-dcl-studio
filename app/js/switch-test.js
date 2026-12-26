/** Guided Switch & Sensor Identification Test engine (pure, zero DOM). */
import { pyRound } from "./pids.js";

export const BITFIELD_SPECS = Object.freeze({
  BITMAP_0: Object.freeze({ bits: 12, hexDigits: 3 }),
  BITMAP_1: Object.freeze({ bits: 12, hexDigits: 3 }),
  FMEM_FLAGS: Object.freeze({ bits: 8, hexDigits: 2 }),
  FMEM_FLAG2: Object.freeze({ bits: 8, hexDigits: 2 }),
});

export const NUMERIC_THRESHOLDS = Object.freeze({
  INDS: Object.freeze({ threshold: 1, digits: 0, unit: "cts" }),
  IOCC: Object.freeze({ threshold: 10, digits: 0, unit: "cts" }),
  IEGR: Object.freeze({ threshold: 15, digits: 0, unit: "cts" }),
  VBAT: Object.freeze({ threshold: 0.2, digits: 2, unit: "V" }),
  ISCDTY: Object.freeze({ threshold: 3, digits: 1, unit: "%" }),
  N: Object.freeze({ threshold: 100, digits: 0, unit: "rpm" }),
  APT: Object.freeze({ threshold: 1, digits: 0, unit: "" }),
  ITP: Object.freeze({ threshold: 10, digits: 0, unit: "cts" }),
  LOAD: Object.freeze({ threshold: 8, digits: 1, unit: "%" }),
  ECT: Object.freeze({ threshold: 2, digits: 1, unit: "°C" }),
  MAF: Object.freeze({ threshold: 15, digits: 0, unit: "cts" }),
  IEGO1: Object.freeze({ threshold: 20, digits: 0, unit: "cts" }),
});

export const WATCHED_CHANNELS = Object.freeze([
  ...Object.keys(BITFIELD_SPECS),
  ...Object.keys(NUMERIC_THRESHOLDS),
]);

export const SWITCH_TEST_STEPS = Object.freeze([
  Object.freeze({
    id: "baseline",
    order: 1,
    title: "Baseline (Idle / Hands Off)",
    instructionAr: "سيب العربية دايرة ومستقرة بدون ما تلمس أي حاجة (البلاور والتكييف مقفولين)",
    instructionEn: "Engine idling steadily, blower & A/C OFF, touch nothing",
    holdSeconds: 10,
    targets: Object.freeze(["BITMAP_0", "BITMAP_1", "FMEM_FLAGS", "VBAT", "ISCDTY", "DSDRPM"]),
  }),
  Object.freeze({
    id: "blower",
    order: 2,
    title: "Cabin Blower (Face Vents, A/C Off)",
    instructionAr: "بكرة التوجيه على الوش فقط · شغّل مروحة الصالون ولمبة التكييف مطفية",
    instructionEn: "Vent dial on Face only, turn cabin blower ON with A/C OFF",
    holdSeconds: 5,
    targets: Object.freeze(["VBAT", "ISCDTY", "BITMAP_0 b11/b9", "BITMAP_1 b2/b3"]),
  }),
  Object.freeze({
    id: "ac_on",
    order: 3,
    title: "A/C Switch ON",
    instructionAr: "شغّل زرار التكييف A/C (بعد تصليح الضفيرة للكمبيوتر) وسيبه 10 ثواني",
    instructionEn: "Switch A/C ON and verify ECU sees request & raises idle",
    holdSeconds: 10,
    targets: Object.freeze(["BITMAP_1 b2/b3 (A/C)", "BITMAP_0 b11 (WAC)", "DSDRPM"]),
  }),
  Object.freeze({
    id: "lights",
    order: 4,
    title: "Headlights + High Beam",
    instructionAr: "شغّل النور الواطي والعالي مع بعض (لمراقبة جهد الدينامو)",
    instructionEn: "Turn headlights + high beam ON (alternator load check)",
    holdSeconds: 5,
    targets: Object.freeze(["VBAT", "ISCDTY", "BITMAP_0", "BITMAP_1"]),
  }),
  Object.freeze({
    id: "radiator_fan",
    order: 5,
    title: "Radiator Fan Kick-In (Warm · Blower OFF)",
    instructionAr: "اقفل البلاور والتكييف تماماً واستنى مروحة الريداتير تلقط لوحدها (سخن)",
    instructionEn: "Blower & A/C OFF; wait for radiator cooling fan to kick in",
    holdSeconds: 10,
    targets: Object.freeze(["BITMAP_0 b9 (Fan)", "VBAT", "ECT", "ISCDTY"]),
  }),
]);

export function formatHex(value, hexDigits = 2) {
  if (!Number.isFinite(value)) return "—";
  return `0x${(Math.trunc(value) >>> 0).toString(16).toUpperCase().padStart(hexDigits, "0")}`;
}

export function snapshotChannels(cartSnapshot) {
  const pids = cartSnapshot?.pids || {};
  const channels = {};
  let ecuT = null;
  for (const name of WATCHED_CHANNELS) {
    const series = pids[name];
    if (!series) continue;
    const latest = series.samples?.length ? series.samples[series.samples.length - 1] : null;
    const summary = series.summary || null;
    const raw = latest?.raw ?? summary?.rawLast;
    const value = latest?.value ?? summary?.last;
    const t = Number.isFinite(latest?.t) ? latest.t : null;
    const n = Number.isFinite(summary?.n) ? summary.n : (series.samples?.length || 0);
    if (raw === undefined && value === undefined) continue;
    channels[name] = {
      raw: Number.isFinite(raw) ? raw : null,
      value: Number.isFinite(value) ? value : null,
      t,
      n,
    };
    if (t !== null && (ecuT === null || t > ecuT)) ecuT = t;
  }
  return { ecuT, channels };
}

export function diffSwitchWindow(beforeSnap, observedByChannel) {
  const beforeChannels = beforeSnap?.channels || {};
  const bitChanges = [];
  const numericChanges = [];

  for (const [channel, spec] of Object.entries(BITFIELD_SPECS)) {
    const before = beforeChannels[channel];
    const samples = observedByChannel?.[channel] || [];
    if (!before || before.raw === null || !samples.length) continue;
    const beforeRaw = before.raw;
    const afterRaw = samples[samples.length - 1].raw;
    if (!Number.isFinite(afterRaw)) continue;
    const observedRaws = [];
    for (const s of samples) {
      if (Number.isFinite(s.raw) && !observedRaws.includes(s.raw)) observedRaws.push(s.raw);
    }
    for (let bit = 0; bit < spec.bits; bit += 1) {
      const beforeBit = (beforeRaw >> bit) & 1;
      const afterBit = (afterRaw >> bit) & 1;
      let everDifferent = false;
      for (const r of observedRaws) {
        if (((r >> bit) & 1) !== beforeBit) {
          everDifferent = true;
          break;
        }
      }
      if (!everDifferent) continue;
      let transition;
      if (beforeBit === 0 && afterBit === 1) transition = "0→1";
      else if (beforeBit === 1 && afterBit === 0) transition = "1→0";
      else if (beforeBit === 0) transition = "0→1→0";
      else transition = "1→0→1";
      bitChanges.push({
        channel,
        bit,
        maskHex: formatHex(1 << bit, spec.hexDigits),
        transition,
        beforeBit,
        afterBit,
        beforeHex: formatHex(beforeRaw, spec.hexDigits),
        afterHex: formatHex(afterRaw, spec.hexDigits),
        observedHex: observedRaws.map((r) => formatHex(r, spec.hexDigits)),
      });
    }
  }

  for (const [channel, spec] of Object.entries(NUMERIC_THRESHOLDS)) {
    const before = beforeChannels[channel];
    const samples = observedByChannel?.[channel] || [];
    if (!before || before.value === null || !samples.length) continue;
    let minVal = Infinity;
    let maxVal = -Infinity;
    let peakVal = before.value;
    let peakDelta = 0;
    let afterVal = before.value;
    for (const s of samples) {
      if (!Number.isFinite(s.value)) continue;
      if (s.value < minVal) minVal = s.value;
      if (s.value > maxVal) maxVal = s.value;
      afterVal = s.value;
      const delta = s.value - before.value;
      if (Math.abs(delta) > Math.abs(peakDelta)) {
        peakDelta = delta;
        peakVal = s.value;
      }
    }
    if (!Number.isFinite(minVal) || Math.abs(peakDelta) < spec.threshold) continue;
    numericChanges.push({
      channel,
      unit: spec.unit,
      before: pyRound(before.value, spec.digits),
      after: pyRound(afterVal, spec.digits),
      min: pyRound(minVal, spec.digits),
      max: pyRound(maxVal, spec.digits),
      peak: pyRound(peakVal, spec.digits),
      peakDelta: pyRound(peakDelta, spec.digits),
    });
  }

  const parts = [];
  for (const b of bitChanges) {
    parts.push(`${b.channel} b${b.bit} ${b.transition} (${b.beforeHex}→${b.afterHex})`);
  }
  for (const n of numericChanges) {
    const sign = n.peakDelta > 0 ? "+" : "";
    const unitSuffix = n.unit ? n.unit : "";
    parts.push(`${n.channel} ${sign}${n.peakDelta}${unitSuffix} (${n.before}→${n.peak})`);
  }
  const summaryText = parts.length ? parts.join(" · ") : "No bit or major sensor changes detected";
  return { bitChanges, numericChanges, summaryText };
}

export function formatMarkerLine({ phase, stepId, ecuT = null, durationMs = null, summary = "" }) {
  const safeStep = String(stepId || "unknown").replace(/[^A-Za-z0-9_-]/g, "_");
  const fields = [`EVENT switch_test`, `phase=${phase}`, `step=${safeStep}`];
  if (Number.isFinite(ecuT)) fields.push(`ecu_t=${pyRound(ecuT, 3)}`);
  if (Number.isFinite(durationMs)) fields.push(`dur_ms=${Math.max(0, Math.round(durationMs))}`);
  if (summary) {
    const clean = String(summary).replace(/[\r\n]+/g, " ").replace(/\s+/g, "_").slice(0, 120);
    fields.push(`summary=${clean}`);
  }
  return fields.join(" ");
}

export function createSwitchTestRunner({ now = () => Date.now() } = {}) {
  let active = null;
  let results = [];

  function findStep(stepId) {
    const found = SWITCH_TEST_STEPS.find((s) => s.id === stepId);
    if (!found) throw new Error(`Unknown switch test step: ${stepId}`);
    return found;
  }

  function observe(cartSnapshot) {
    if (!active || !cartSnapshot?.pids) return active;
    const pids = cartSnapshot.pids;
    for (const name of WATCHED_CHANNELS) {
      const series = pids[name];
      if (!series?.samples?.length) continue;
      const cursor = active.cursors[name];
      const bucket = active.observed[name] || (active.observed[name] = []);
      for (const sample of series.samples) {
        if (!Number.isFinite(sample.t)) continue;
        if (cursor !== undefined && sample.t <= cursor) continue;
        bucket.push({ raw: sample.raw, value: sample.value, t: sample.t });
        active.cursors[name] = sample.t;
        if (active.ecuEndT === null || sample.t > active.ecuEndT) active.ecuEndT = sample.t;
      }
    }
    active.sampleCount = Object.values(active.observed).reduce((sum, list) => sum + list.length, 0);
    return active;
  }

  function startStep(stepId, cartSnapshot) {
    const step = findStep(stepId);
    const before = snapshotChannels(cartSnapshot);
    const cursors = {};
    for (const [name, ch] of Object.entries(before.channels)) {
      if (ch.t !== null) cursors[name] = ch.t;
    }
    active = {
      stepId: step.id,
      order: step.order,
      title: step.title,
      holdSeconds: step.holdSeconds,
      startedAt: now(),
      ecuStartT: before.ecuT,
      ecuEndT: before.ecuT,
      before,
      cursors,
      observed: {},
      sampleCount: 0,
    };
    return {
      stepId: active.stepId,
      startedAt: active.startedAt,
      ecuStartT: active.ecuStartT,
      markerLine: formatMarkerLine({ phase: "start", stepId: active.stepId, ecuT: active.ecuStartT }),
    };
  }

  function finishStep(cartSnapshot) {
    if (!active) return null;
    if (cartSnapshot) observe(cartSnapshot);
    const after = snapshotChannels(cartSnapshot);
    const endedAt = now();
    const durationMs = Math.max(0, endedAt - active.startedAt);
    const ecuEndT = after.ecuT ?? active.ecuEndT ?? active.ecuStartT;
    const diff = diffSwitchWindow(active.before, active.observed);
    const trial = {
      stepId: active.stepId,
      order: active.order,
      title: active.title,
      startedAt: active.startedAt,
      endedAt,
      durationMs,
      ecuStartT: active.ecuStartT,
      ecuEndT,
      sampleCount: active.sampleCount,
      before: active.before.channels,
      after: after.channels,
      diff,
      summaryText: diff.summaryText,
      markerLine: formatMarkerLine({
        phase: "end",
        stepId: active.stepId,
        ecuT: ecuEndT,
        durationMs,
        summary: diff.summaryText,
      }),
    };
    results = [...results.filter((r) => r.stepId !== trial.stepId), trial].sort((a, b) => a.order - b.order);
    active = null;
    return trial;
  }

  function cancelStep() {
    if (!active) return null;
    const cancelled = active;
    active = null;
    return {
      stepId: cancelled.stepId,
      markerLine: formatMarkerLine({ phase: "cancel", stepId: cancelled.stepId, ecuT: cancelled.ecuEndT }),
    };
  }

  function reset() {
    active = null;
    results = [];
  }

  function getState() {
    return {
      active: active ? {
        stepId: active.stepId,
        order: active.order,
        title: active.title,
        holdSeconds: active.holdSeconds,
        startedAt: active.startedAt,
        elapsedMs: Math.max(0, now() - active.startedAt),
        ecuStartT: active.ecuStartT,
        sampleCount: active.sampleCount,
      } : null,
      results: [...results],
      completedCount: results.length,
      totalSteps: SWITCH_TEST_STEPS.length,
    };
  }

  function buildReport({ recordingId = null, variant = null, appVersion = null, firmware = null } = {}) {
    return {
      schema: "escortscope-switch-test-v1",
      exportedAt: new Date(now()).toISOString(),
      appVersion,
      firmware,
      recordingId,
      variant,
      completedCount: results.length,
      totalSteps: SWITCH_TEST_STEPS.length,
      trials: results.map(({ markerLine, ...rest }) => rest),
    };
  }

  return {
    startStep,
    observe,
    finishStep,
    cancelStep,
    reset,
    getState,
    buildReport,
  };
}
