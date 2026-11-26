/**
 * Pure ES data module (zero DOM) defining the Engineering Lab Field Experiment Queue
 * for the 1998 Ford Escort 1.6 Zetec-E SME-105 (97AB-12A650-KA).
 */

import {
  EXPERIMENT_CATALOGUE,
  VARIANTS,
  firmwareCompatibility,
  parseFirmwareVersion,
} from "./protocol.js";

/**
 * Concise engineering rules verified from Ford LHBH1 ch.13 and 112 SME-105 captures.
 */
export const ECU_MODE_EXIT_GUIDE = Object.freeze([
  Object.freeze({
    id: "normal_cart_auto_idle",
    title: "Normal CART modes auto-return to idle",
    modes: Object.freeze(["03H", "21H", "22H", "23H", "24H", "25H", "26H", "27H", "41H", "42H"]),
    keyCycleRequired: false,
    text: "Normal CART modes (03H, 21H, 22H, 23H, 24H, 25H, 26H, 27H, 41H, 42H) return to CART idle automatically when DPS goes idle (nextMode = FF observed on SME-105) — NO ignition key-off needed between them.",
  }),
  Object.freeze({
    id: "sticky_link_ending",
    title: "Sticky / link-ending modes require Key OFF → 10 s → ON",
    modes: Object.freeze(["80CE 7F20", "8174"]),
    keyCycleRequired: true,
    text: "Sticky / link-ending modes (OFF 80CE 7F20 and CHANGE_BAUD 8174) MUST be followed by Key OFF → wait 10 s → Key ON to restore CART communication.",
  }),
  Object.freeze({
    id: "ram_map_and_sticky_flags",
    title: "RAM maps and sticky flags persist within one key cycle",
    modes: Object.freeze(["42A6→22C6", "242E", "271E", "0381"]),
    keyCycleRequired: false,
    text: "ECU RAM maps (loaded DMR/PID maps) and sticky flags (FC1F / Bit 14) persist within a key cycle: keep the same key cycle when chaining DMR_REG → DMRMAP (242E) / BOTH (271E), and perform Key OFF → 10 s → Key ON when you want a cold baseline (0381) or after state-changing commands.",
  }),
]);

export const KEY_CYCLE_RULES = Object.freeze({
  none: Object.freeze({
    id: "none",
    label: "No key cycle needed",
    shortLabel: "No key-off",
    detail: "Returns to CART idle automatically (nextMode = FF). Continue in the same key cycle.",
    tone: "neutral",
    requiresCycle: false,
  }),
  cold_before: Object.freeze({
    id: "cold_before",
    label: "Cold Key-ON before",
    shortLabel: "Cold Key-ON before",
    detail: "Perform Key OFF → wait 10 s → Key ON before running to check fresh power-up flags (BC1F vs FC1F).",
    tone: "info",
    requiresCycle: true,
  }),
  same_cycle: Object.freeze({
    id: "same_cycle",
    label: "Same key cycle required",
    shortLabel: "Keep Key ON",
    detail: "Do NOT turn ignition off: run immediately in the same key cycle so the ECU keeps the RAM/DMR map loaded by steps 4–6.",
    tone: "accent",
    requiresCycle: false,
  }),
  recommended_after: Object.freeze({
    id: "recommended_after",
    label: "Key cycle recommended after",
    shortLabel: "Key OFF → 10 s → ON after",
    detail: "State-changing or alternate self-test probe. Cycle ignition (Key OFF → wait 10 s → Key ON) afterwards for a clean ECU state.",
    tone: "warn",
    requiresCycle: true,
  }),
  required_after: Object.freeze({
    id: "required_after",
    label: "Key OFF → 10 s → ON REQUIRED after",
    shortLabel: "MUST Key OFF → 10 s → ON",
    detail: "Breaks or ends the DCL link. You MUST turn Key OFF, wait 10 s, and turn Key ON to restore CART communication.",
    tone: "danger",
    requiresCycle: true,
  }),
});

export const VEHICLE_STATES = Object.freeze({
  koeo_stationary: Object.freeze({
    id: "koeo_stationary",
    label: "Key ON · Engine OFF · Stationary",
    pill: "Key ON · Engine OFF",
    detail: "Vehicle stationary, neutral, parking brake applied, ignition Key ON, engine OFF.",
  }),
  koeo_or_koer: Object.freeze({
    id: "koeo_or_koer",
    label: "Key ON (Engine OFF or Running)",
    pill: "Key ON (OFF or Running)",
    detail: "Vehicle stationary, parking brake applied, ignition Key ON (engine OFF or idling steadily).",
  }),
  koer_stationary: Object.freeze({
    id: "koer_stationary",
    label: "Key ON · Engine Running · Stationary",
    pill: "Engine Running · Idle",
    detail: "Vehicle stationary, neutral, parking brake applied, warm engine idling steadily.",
  }),
});

function defineStep(order, spec) {
  return Object.freeze({
    order,
    priority: false,
    catalogueKey: null,
    ...spec,
  });
}

export const LAB_STAGES = Object.freeze([
  Object.freeze({
    id: "baseline",
    order: 1,
    title: "Stage 1 · Passive & Cold Baseline",
    vehicleState: "koeo_stationary",
    summary: "Verify bus & ROM ID with zero TX, then read cold ECU flags before running other modes.",
    steps: Object.freeze([
      defineStep(1, {
        id: "LISTEN_9600",
        kind: "passive",
        variantKey: "LISTEN_9600",
        hex: "RO ONLY",
        title: "Passive 9600 Bus Listen",
        vehicleState: "koeo_stationary",
        keyCycle: "none",
        minFw: 30,
        goal: "Zero-TX check: confirm CART frames and ROM ID 38AD appear in ECU Status (IW1).",
      }),
      defineStep(2, {
        id: "ECU_STATUS",
        kind: "catalogue",
        catalogueKey: "A_ECU_STATUS",
        variantKey: "ECU_STATUS",
        hex: "0381",
        title: "Cold ECU Status Baseline",
        vehicleState: "koeo_stationary",
        keyCycle: "cold_before",
        minFw: 24,
        goal: "Check whether fresh key-on DCL flags start at BC1F or already show sticky FC1F.",
      }),
    ]),
  }),
  Object.freeze({
    id: "discovery",
    order: 2,
    title: "Stage 2 · Discovery — PID Map & DMR Memory Windows",
    vehicleState: "koeo_stationary",
    summary: "No key-off needed between steps 3–8. Steps 7–8 intentionally reuse the DMR map loaded by 4–6 in the same key cycle.",
    steps: Object.freeze([
      defineStep(3, {
        id: "PIDMAP_23",
        kind: "catalogue",
        catalogueKey: "PIDMAP_23",
        variantKey: "PIDMAP_23",
        hex: "235E",
        title: "Read ECU PID Map (Mode 23H)",
        vehicleState: "koeo_stationary",
        keyCycle: "none",
        minFw: 32,
        priority: true,
        goal: "Priority #1: ask SME-105 for its stored PID list. Open in Frame Inspector → PID Map Discovery.",
      }),
      defineStep(4, {
        id: "DMR_REG",
        kind: "catalogue",
        catalogueKey: "DMR_REG",
        variantKey: "DMR_REG",
        hex: "42A6→22C6",
        title: "DMR Register Window (0x0010–0x004B)",
        vehicleState: "koeo_stationary",
        keyCycle: "none",
        minFw: 32,
        priority: true,
        goal: "60 bytes. Press & release throttle 2× during the 10 s capture, then filter Changed only in Frame Inspector.",
      }),
      defineStep(5, {
        id: "DMR_RAM0",
        kind: "catalogue",
        catalogueKey: "DMR_RAM0",
        variantKey: "DMR_RAM0",
        hex: "42A6→22C6",
        title: "DMR RAM Window 0 (0x0081–0x00BC)",
        vehicleState: "koeo_stationary",
        keyCycle: "none",
        minFw: 32,
        goal: "60 bytes (base 0x0080). Inspect stable vs live-changing upper registers/RAM.",
      }),
      defineStep(6, {
        id: "DMR_RAM1",
        kind: "catalogue",
        catalogueKey: "DMR_RAM1",
        variantKey: "DMR_RAM1",
        hex: "42A6→22C6",
        title: "DMR RAM/KAM Window 1 (0x0101–0x013C)",
        vehicleState: "koeo_stationary",
        keyCycle: "none",
        minFw: 32,
        goal: "60 bytes (base 0x0100). Verify KAM/RAM readback before any future write research.",
      }),
      defineStep(7, {
        id: "DMRMAP",
        kind: "catalogue",
        catalogueKey: "J_READ_DMRMAP",
        variantKey: "DMRMAP",
        hex: "242E",
        title: "Verify Stored DMR Map",
        vehicleState: "koeo_stationary",
        keyCycle: "same_cycle",
        minFw: 24,
        goal: "Run immediately after steps 4–6 (no key-off) to confirm ECU retained the 60 offsets instead of 200 zeros.",
      }),
      defineStep(8, {
        id: "BOTH",
        kind: "catalogue",
        catalogueKey: "L_READ_COMBINED",
        variantKey: "BOTH",
        hex: "271E",
        title: "Combined PID + DMR Read",
        vehicleState: "koeo_stationary",
        keyCycle: "same_cycle",
        minFw: 24,
        goal: "Run in the same key cycle after a DMR window to observe combined PID+DMR slots.",
      }),
    ]),
  }),
  Object.freeze({
    id: "controlled",
    order: 3,
    title: "Stage 3 · Controlled Alternate & Flag-Clear Probes",
    vehicleState: "koeo_stationary",
    summary: "State-changing or alternate self-test probes. Cycle ignition (Key OFF → 10 s → ON) afterwards for a clean ECU state.",
    steps: Object.freeze([
      defineStep(9, {
        id: "KOEO_ALT",
        kind: "catalogue",
        catalogueKey: "D_KOEO_2594",
        variantKey: "KOEO_ALT",
        hex: "2594",
        title: "Alternate KOEO Self-Test",
        vehicleState: "koeo_stationary",
        keyCycle: "recommended_after",
        minFw: 27,
        goal: "Compare flxkrmr 2594 against proven 253E in an isolated run (60 s).",
      }),
      defineStep(10, {
        id: "STOP_PID_FLOW",
        kind: "catalogue",
        catalogueKey: "Q_STOP_PID_FLOW",
        variantKey: "STOP_PID_FLOW",
        hex: "411E",
        title: "Stop / Zero PID Flow",
        vehicleState: "koeo_stationary",
        keyCycle: "recommended_after",
        minFw: 27,
        goal: "Test flow-control stop behavior; key cycle if CART stream halts.",
      }),
      defineStep(11, {
        id: "CLEAR_A1",
        kind: "catalogue",
        catalogueKey: "H_CLEAR_FLAGS",
        variantKey: "CLEAR_A1",
        hex: "01A1",
        title: "Clear DCL Flags (01A1)",
        vehicleState: "koeo_stationary",
        keyCycle: "recommended_after",
        minFw: 27,
        goal: "State-changing (4 s): test if DCL error/flag bits reset.",
      }),
      defineStep(12, {
        id: "CLEAR_F4",
        kind: "catalogue",
        catalogueKey: "H_CLEAR_FLAGS_ALT",
        variantKey: "CLEAR_F4",
        hex: "01F4",
        title: "Clear DCL Errors (01F4)",
        vehicleState: "koeo_stationary",
        keyCycle: "recommended_after",
        minFw: 27,
        goal: "flxkrmr alternate flag-clear candidate (4 s); keep separate from 01A1.",
      }),
    ]),
  }),
  Object.freeze({
    id: "sticky",
    order: 4,
    title: "Stage 4 · Sticky / Link-Ending Modes — Run LAST",
    vehicleState: "koeo_stationary",
    summary: "These modes break or end the DCL link. You MUST turn Key OFF, wait 10 seconds, and turn Key ON to reconnect.",
    steps: Object.freeze([
      defineStep(13, {
        id: "CHANGE_BAUD",
        kind: "catalogue",
        catalogueKey: "M_CHANGE_BAUD",
        variantKey: "CHANGE_BAUD",
        hex: "8174",
        title: "Baud Rate Switch Candidate",
        vehicleState: "koeo_stationary",
        keyCycle: "required_after",
        minFw: 27,
        goal: "Mode-changing (10 s) with no verified recovery. MUST Key OFF → 10 s → Key ON after.",
      }),
      defineStep(14, {
        id: "GO_OFFLINE",
        kind: "catalogue",
        catalogueKey: "OFF_GO_OFFLINE",
        variantKey: "OFF",
        hex: "80CE 7F20",
        title: "Go Offline / End CART",
        vehicleState: "koeo_stationary",
        keyCycle: "required_after",
        minFw: 21,
        goal: "Sticky until ignition cycle (LHBH1 Mode 80H). Stops CART sync until Key OFF → ON.",
      }),
    ]),
  }),
]);

export const PROVEN_TAB_LINKS = Object.freeze([
  Object.freeze({
    id: "live",
    targetTab: "live",
    tabLabel: "Open Live Tab",
    title: "Live Telemetry",
    hex: "4196→21F6",
    variants: Object.freeze(["LIVE", "LIVE2", "LIVE3", "ALL"]),
    items: Object.freeze(["LIVE", "LIVE2", "LIVE3", "ALL (4196→21F6)"]),
    summary: "Proven daily live PID telemetry profiles.",
  }),
  Object.freeze({
    id: "codes",
    targetTab: "codes",
    tabLabel: "Open Faults & Self-Tests Tab",
    title: "Faults & Self-Tests",
    hex: "260E / 26A4 / 253E / 0291",
    variants: Object.freeze(["0E", "A4", "KOEO", "KOER", "CLR"]),
    items: Object.freeze([
      "Stored Codes (260E / 26A4)",
      "KOEO (253E)",
      "KOER (253E)",
      "Output State Check (after KOEO Bit 14)",
      "Clear DTC (0291)",
    ]),
    summary: "Stored code reads, KOEO/KOER self-tests, Output State Check, and DTC clear.",
  }),
]);

/**
 * Returns the flattened ordered Field Experiment Queue with 1-based `order`
 * and resolved stage, rule, and catalogue metadata.
 */
export function labQueueSteps() {
  const result = [];
  let order = 1;
  for (const stage of LAB_STAGES) {
    for (const step of stage.steps) {
      const catalogueEntry = step.catalogueKey
        ? EXPERIMENT_CATALOGUE[step.catalogueKey] || null
        : null;
      const variantEntry = step.variantKey ? VARIANTS[step.variantKey] || null : null;
      result.push(Object.freeze({
        ...step,
        order,
        stageId: stage.id,
        stageOrder: stage.order,
        stageTitle: stage.title,
        stageSummary: stage.summary,
        keyCycleMeta: KEY_CYCLE_RULES[step.keyCycle] || KEY_CYCLE_RULES.none,
        vehicleStateMeta: VEHICLE_STATES[step.vehicleState] || VEHICLE_STATES.koeo_stationary,
        catalogueEntry,
        variantEntry,
      }));
      order += 1;
    }
  }
  return Object.freeze(result);
}

function hasRecordedVariant(recordedVariants, variantKey) {
  if (!recordedVariants || !variantKey) return false;
  if (recordedVariants instanceof Set) return recordedVariants.has(variantKey);
  if (Array.isArray(recordedVariants)) return recordedVariants.includes(variantKey);
  if (typeof recordedVariants === "object") return Boolean(recordedVariants[variantKey]);
  return false;
}

/**
 * Computes readiness, firmware support, and rule metadata for a Lab queue step.
 */
export function labStepState(step, {
  connected = false,
  busy = false,
  recovering = false,
  reviewActive = false,
  fw = null,
  recordedVariants = null,
} = {}) {
  const keyCycleMeta = KEY_CYCLE_RULES[step?.keyCycle] || KEY_CYCLE_RULES.none;
  const vehicleStateMeta = VEHICLE_STATES[step?.vehicleState] || VEHICLE_STATES.koeo_stationary;
  if (!step) {
    return Object.freeze({
      supported: false,
      canRun: false,
      recorded: false,
      reason: "Unknown lab step.",
      keyCycleMeta,
      vehicleStateMeta,
    });
  }

  const catalogueEntry = step.catalogueKey
    ? EXPERIMENT_CATALOGUE[step.catalogueKey] || null
    : null;
  const minFw = Math.max(
    Number(step.minFw) || 0,
    Number(catalogueEntry?.requiredFirmwareVersion) || 0,
  );
  const compat = firmwareCompatibility(
    catalogueEntry || { requiredFirmwareVersion: minFw },
    fw,
  );
  const parsedFw = parseFirmwareVersion(fw);
  const supported = compat.supported && parsedFw != null && parsedFw >= minFw;
  const recorded = hasRecordedVariant(recordedVariants, step.variantKey);

  let reason = "";
  if (!connected) {
    reason = !supported && parsedFw != null
      ? compat.message
      : "Connect bridge to run.";
  } else if (reviewActive) {
    reason = "Exit recording review before running live ECU commands.";
  } else if (recovering) {
    reason = "Bridge recovery in progress; wait for safe IDLE.";
  } else if (busy) {
    reason = "Another bridge session is already running.";
  } else if (!supported) {
    reason = compat.message || `Requires Firmware v${minFw}+.`;
  }

  const canRun = Boolean(connected && !busy && !recovering && !reviewActive && supported);

  return Object.freeze({
    supported,
    canRun,
    recorded,
    reason,
    keyCycleMeta,
    vehicleStateMeta,
  });
}
