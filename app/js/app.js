import { initChoiceSheets, describeRecordingOption } from "./choice-sheet.js";
import { createReviewControls } from "./review-controls.js";
import { createIgnitionReview } from "./ignition-review.js";
import { reconcileOutcome } from "./session-history.js";
import { sessionWarning } from "./session-outcome.js";
import { warningsForDiagnosticSession } from "./dtc-history.js";
import { wireKline } from "./kline-ui.js";
import { mountCluster } from "./cluster.js";
let instruments;
import { createKoerGuide } from "./koer-guide.js";
import { BleTransport, bluetoothAvailable, foregroundRecoveryFailure } from "./ble.js";
import { WifiTransport, DIRECT_AP_SSID, nativeWifiProfileMatches } from "./wifi.js";
import { createController, candidateRequiresOperatorConfirmation, candidateRequiredStateText } from "./controller.js";
import { createCartDecoder } from "./cart.js";
import { APP_VERSION, createLineBuffer, DCL_BLOCKED_CANDIDATES, EXPERIMENT_CATALOGUE, MEM_EXPERIMENTS, VARIANTS, firmwareCompatibility, parseLine } from "./protocol.js";
import { createSession, noteSessionLine } from "./session.js";
import { pidSetForVariant } from "./pids.js";
import { createMockTransport, createReplay } from "./mock-transport.js";
import { STR } from "./strings.js";
import { createRecording, exportDiscoveryPassArchive, exportAllExperimentsArchive, listRecordings, recordingBlob, recoverInterruptedRecordings, takeoverRecording } from "./recording.js";
import { applyStaticStrings, confirmDialog, exportCsv, exportLog, reorderPinnedSensor, pinnedSensors, getSelectedDclCandidates, isDashboardArranging, toggleDashboardArrangement, setDashboardDensity, setDashboardColumns, toggleDashboardFocus, inspectSensorChart, closeSensorDetails, openSensorDetails, refreshDashboardCharts, render, renderDclCommandExplorer, wireDclCommandExplorer, renderEventHistory, renderWarningHistory, setSensorChartRange, showView, toggleSensorPin } from "./ui.js";
import { labQueueSteps, labStepState } from "./lab-plan.js";
import { closeDiagnosticRun, flushDiagnosticQueue, diagnosticHistory, recentDiagnosticEvents, recordDiagnosticEvent, recordDiagnosticSample, recordDiagnosticWarning, setDiagnosticStorageErrorHandler, startDiagnosticRun } from "./diagnostics.js";
import { exportDiagnosticZip, exportGroupCsv, exportSensorCsv, saveOrShare } from "./exports.js";
import { lookupCode } from "./codes-db.js";
import { sensorFreshnessTransitions } from "./live-dashboard.js";
import { initAnalysisUI } from "./analysis-ui.js";
import { mountDiscovery } from "./discovery-ui.js";
import { SWITCH_TEST_STEPS, createSwitchTestRunner } from "./switch-test.js";

import { savedDiagnosticTests, diagnosticTestReport } from "./test-history.js";

const DEMO_FILES = {
  "0E": "./demo/read-0e.txt",
  KOEO: "./demo/koeo.txt",
  LIVE: "./demo/live-engine-off.txt",
};

const buffer = createLineBuffer();
let transport = null;
let selectedTransport = "wifi";
let previousAudit = { link: null, phase: null, message: null };
let previousSessionKey = "";
const previousFreshness = new Map();
let wired = false;
let resumeWork = null;
let transportSwitchWork = null;
let connectWork = null;
let wifiProfileRejectionWork = null;
let protectedCapture = false;
let trackedArchiveId = "";
let operatorSave = Promise.resolve(false);
let analysisUI = null;
let choiceSheets = null;
const RECOVERY_SNAPSHOT_KEY = "sme105-recovery-snapshot";
const WEBVIEW_RECOVERY_REASON = "WebView was recreated before the active controller state could be restored";
const RECOVERY_SNAPSHOT_FIELDS = ["recordingId", "variant", "bootId", "sessionId", "lastSeq", "savedAt", "operatorStop"];
let restoredRecovery = null;
let lastRecoveryCheckpoint;
const koerGuide = createKoerGuide({ journal: (type, detail) => {
  const pending = recordDiagnosticEvent(type, detail, "koer");
  if (type === "KOER_OPERATOR_EVENT") operatorSave = pending;
  return pending;
} });
let koerEvidenceCount = 0;
let koerBit14EvidenceCount = 0;
const switchTest = createSwitchTestRunner();
const nativeApp = () => !!window.Capacitor?.isNativePlatform?.();

function isLiveVariant(variant) {
  return VARIANTS[variant]?.kind === "live";
}

function readRecoverySnapshot() {
  try {
    const value = JSON.parse(readStorage(RECOVERY_SNAPSHOT_KEY) || "null");
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function validRecoverySnapshot(snapshot, recordingId, variant, at = Date.now()) {
  if (!snapshot) return false;
  const hasTransport = Object.prototype.hasOwnProperty.call(snapshot, "transport");
  if (hasTransport && !["wifi", "ble"].includes(snapshot.transport)) return false;
  if (Object.keys(snapshot).length !== RECOVERY_SNAPSHOT_FIELDS.length + Number(hasTransport) ||
      !RECOVERY_SNAPSHOT_FIELDS.every(key => Object.prototype.hasOwnProperty.call(snapshot, key))) return false;
  const validIdentifier = value => (typeof value === "string" && value.length > 0 && value.length <= 128) ||
    (Number.isSafeInteger(value) && value >= 0);
  return snapshot.recordingId === recordingId && snapshot.variant === variant && isLiveVariant(snapshot.variant) &&
    validIdentifier(snapshot.bootId) && validIdentifier(snapshot.sessionId) &&
    (snapshot.lastSeq === null || (Number.isSafeInteger(snapshot.lastSeq) && snapshot.lastSeq >= 0)) &&
    Number.isFinite(snapshot.savedAt) && snapshot.savedAt <= at && at - snapshot.savedAt < 30_000 &&
    typeof snapshot.operatorStop === "boolean";
}

function clearRecoverySnapshot() {
  if (lastRecoveryCheckpoint === null) return;
  writeStorage(RECOVERY_SNAPSHOT_KEY, "");
  lastRecoveryCheckpoint = null;
}

function persistRecoverySnapshot(state = controller.state, force = false) {
  const op = state.op;
  const archive = state.archive;
  if (op?.kind !== "live" || !isLiveVariant(op.variant) || !archive?.id || archive.closed) {
    clearRecoverySnapshot();
    return;
  }
  const session = op.session;
  const snapshot = {
    recordingId: archive.id,
    transport: state.transport,
    variant: op.variant,
    bootId: session?.bootId ?? null,
    sessionId: session?.sessionId ?? session?.epoch ?? null,
    lastSeq: Number.isSafeInteger(session?.lastSeq) && session.lastSeq >= 0 ? session.lastSeq : null,
    savedAt: Date.now(),
    operatorStop: !!op.operatorStop,
  };
  // Replay derives the resume sequence from committed archive rows. Only the
  // capture identity and an operator Stop need a synchronous write per change.
  const prev = lastRecoveryCheckpoint;
  if (!force && prev && snapshot.savedAt >= prev.savedAt && snapshot.savedAt - prev.savedAt < 1000 &&
      prev.recordingId === snapshot.recordingId && prev.transport === snapshot.transport && prev.variant === snapshot.variant &&
      prev.bootId === snapshot.bootId && prev.sessionId === snapshot.sessionId && prev.operatorStop === snapshot.operatorStop) return;
  writeStorage(RECOVERY_SNAPSHOT_KEY, JSON.stringify(snapshot));
  lastRecoveryCheckpoint = snapshot;
}

function createRecoveryCart(variant, archive, sampleGate) {
  return createCartDecoder(pidSetForVariant(variant), {
    historyLimit: 512,
    onSample(sample) {
      if (!sampleGate.enabled) return;
      sample.receivedAt ??= Date.now();
      archive.sample(sample);
      recordDiagnosticSample(sample, { variant, source: "bridge" });
    },
  });
}

export async function restoreCaptureHistory(archive, snapshot) {
  const session = createSession();
  const sampleGate = { enabled: false };
  const cart = createRecoveryCart(snapshot.variant, archive, sampleGate);
  const savedGaps = archive.sequenceGaps || [];
  session.sequenceGaps = savedGaps.map(gap => ({
    lost: gap.lost, from: gap.from, to: gap.to, source: "archive",
  }));
  const hasGap = gap => session.sequenceGaps.some(item =>
    item.lost === gap.lost && item.from === gap.from && item.to === gap.to);
  const addGap = (lost, from, to, source) => {
    const gap = { lost, from, to, source };
    if (hasGap(gap)) return;
    session.sequenceGaps.push(gap);
    archive.recordGap(lost, from, to);
  };
  let found = false;
  const consumeLine = line => {
    const parsed = parseLine(line);
    if (parsed.type === "session_start") {
      const sessionId = parsed.fields?.session_id ?? parsed.fields?.epoch;
      if (String(parsed.fields?.boot_id ?? "").toUpperCase() !== String(snapshot.bootId).toUpperCase() ||
          String(sessionId ?? "").toUpperCase() !== String(snapshot.sessionId).toUpperCase()) return;
      if (!found) {
        noteSessionLine(session, parsed);
        session.sessionId = sessionId ?? null;
        session.sequenceGaps ||= [];
        session.lastSeq = null;
        found = true;
      }
      return;
    }
    if (!found) return;
    if (parsed.type === "rx" || parsed.type === "rx_batch") {
      const events = parsed.type === "rx" ? [parsed] : parsed.events;
      const accepted = [];
      for (const event of events) {
        const sequence = event.seq;
        if (sequence != null && session.lastSeq != null && sequence <= session.lastSeq) continue;
        if (sequence != null && session.lastSeq != null && sequence > session.lastSeq + 1) {
          addGap(sequence - session.lastSeq - 1, session.lastSeq + 1, sequence - 1, "sequence");
        }
        if (sequence != null) session.lastSeq = sequence;
        accepted.push(event);
      }
      if (!accepted.length) return;
      noteSessionLine(session, parsed.type === "rx" ? accepted[0] : { ...parsed, events: accepted });
      for (const event of accepted) cart.pushRx(event.t_us, event.byte, null);
      return;
    }
    if (parsed.type === "event" && parsed.raw.startsWith("EVENT telemetry_gap ")) {
      const lost = Number(parsed.fields?.lost), from = Number(parsed.fields?.from), to = Number(parsed.fields?.to);
      if (Number.isSafeInteger(lost) && lost > 0 && Number.isSafeInteger(from) && Number.isSafeInteger(to)) {
        addGap(lost, from, to, "telemetry_gap");
        if (session.lastSeq == null || to > session.lastSeq) session.lastSeq = to;
      }
    }
    const sequenceGap = /^EVENT sequence_gap lost=(\d+) from=(\d+|unknown) to=(\d+|unknown)$/.exec(parsed.raw);
    if (sequenceGap) {
      addGap(Number(sequenceGap[1]), sequenceGap[2] === "unknown" ? null : Number(sequenceGap[2]),
        sequenceGap[3] === "unknown" ? null : Number(sequenceGap[3]), "archive");
    }
    noteSessionLine(session, parsed);
  };

  const blob = await recordingBlob(archive.id, "raw");
  if (typeof blob.stream === "function") {
    const reader = blob.stream().getReader();
    const decoder = new TextDecoder();
    let pending = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline;
      while ((newline = pending.indexOf("\n")) >= 0) {
        consumeLine(pending.slice(0, newline).replace(/\r$/, ""));
        pending = pending.slice(newline + 1);
      }
    }
    pending += decoder.decode();
    if (pending) consumeLine(pending.replace(/\r$/, ""));
  } else {
    for (const line of (await blob.text()).split(/\r?\n/)) if (line) consumeLine(line);
  }
  if (!found) {
    Object.assign(session, {
      started: true,
      bootId: snapshot.bootId,
      sessionId: snapshot.sessionId,
      epoch: snapshot.sessionId,
      sequenceGaps: session.sequenceGaps || [],
    });
  }
  // Resume strictly from the last sequence durably persisted in the archive.
  // Do NOT advance session.lastSeq to the optimistic in-memory snapshot sequence,
  // and do NOT fabricate a gap before resume. Resuming from the durable archive cursor
  // allows the bridge's replay ring to redeliver uncommitted records; any duplicates
  // will be filtered by the controller's sequence deduplication, and a GAP is recorded
  // only if the bridge indicates the range was evicted.
  // If no sequences were ever committed to the archive, session.lastSeq remains null,
  // which maps to sentinel 0 when issuing RESUME.
  sampleGate.enabled = true;
  return { session, cart };
}

function attachRecoveryFinishPolicy(archive, recovery) {
  const finish = archive.finish.bind(archive);
  archive.finish = (verdict, ...args) => {
    if (!recovery.resumeAcknowledged && verdict?.valid !== true) {
      recovery.finalizationFailed = true;
      verdict = {
        ...verdict,
        valid: false,
        status: "INCOMPLETE",
        reasons: [WEBVIEW_RECOVERY_REASON],
        end: verdict?.end || null,
      };
    }
    return finish(verdict, ...args);
  };
}

async function restoreControllerForRecovery(archive, snapshot) {
  const { session, cart } = await restoreCaptureHistory(archive, snapshot);
  const recovery = { archive, resumeAcknowledged: false, connectionNotified: false, finalizationFailed: false };
  attachRecoveryFinishPolicy(archive, recovery);
  const state = controller.state;
  state.archive = archive;
  state.cart = cart;
  state.op = {
    variant: snapshot.variant,
    kind: "live",
    source: "bridge",
    startedAt: archive.started || snapshot.savedAt,
    operatorStop: snapshot.operatorStop,
    forceStatus: null,
    forceReason: "",
    session,
  };
  state.link = "reconnecting";
  state.phase = snapshot.operatorStop ? "stopping" : "read";
  state.transport = snapshot.transport ?? configuredTransport();
  state.transportStatus = "reconnecting";
  state.wifiAuthenticated = false;
  state.recoveryDeadline = Date.now() + 30_000;
  state.resuming = false;
  state.message = state.transport === "ble" ? "Restored the active recording; waiting for the paired Bluetooth bridge" : "Restored the active recording; waiting for authenticated Wi-Fi recovery";
  restoredRecovery = recovery;
  trackedArchiveId = archive.id;
}

async function finalizeUnrestorableRecording(recordingId, variant, taskClosed = false) {
  const archive = await takeoverRecording(recordingId, error => {
    recordDiagnosticEvent("RECORDING_TAKEOVER_ERROR", { recordingId, message: error.message }, "recording");
  });
  archive.line(taskClosed ? "EVENT android_task_removed" : "EVENT webview_recreated controller_state_restored=0");
  await archive.finish({ valid: false, status: "INCOMPLETE", reasons: [taskClosed ? "App closed from Recents" : WEBVIEW_RECOVERY_REASON] });
  recordDiagnosticEvent("RECORDING_TAKEN_OVER_INCOMPLETE", { recordingId, variant }, "recording");
}

const controller = createController({
  send(command) {
    if (!transport) return;
    if (controller.state.link !== "ready") {
      if (command === "STOP" && controller.state.op) {
        controller.state.op.operatorStop = true;
      }
      return;
    }
    void transport.write(command).catch(() => {});
  },
});

const reviewControls = createReviewControls({ state: controller.state, render: renderApp, closeDetails: closeSensorDetails });
function singleCandidateWarning(spec) {
  const effects = {
    READ_ONLY: "Fixed read candidate. This records raw RO bytes and does not verify ECU ownership or command meaning.",
    SELF_TEST: "Diagnostic self-test candidate. It may actuate relays or other test outputs; keep the vehicle stationary with the engine OFF.",
    STATE_CHANGING: "State-changing candidate. It can clear ECU DCL flags or change ECU state; capture stored codes first.",
    CONFIG_CHANGE: spec.word === "8174"
      ? "Baud configuration candidate. It may desynchronize the DCL link; no automatic baud recovery is performed."
      : "Configuration candidate. It may replace ECU map/configuration state; its payload and meaning are not verified for this ECU.",
    SEQUENCE_DEPENDENT: "Sequence-dependent control candidate. Use only when its stated ECU flow prerequisite is currently satisfied; it may stop an active PID stream or leave diagnostic mode.",
  }[spec.classification] || "Fixed candidate; command meaning remains unverified.";
  return [
    `Confirm that the vehicle is stationary, the transmission is in neutral, the parking brake is applied, ignition is ON, and the engine is OFF.`,
    `Classification: ${spec.classification} · risk ${spec.risk}. Required ECU state: ${spec.requiredEcuState}.`,
    effects,
    `Transmission: ${spec.armCommand} → ${spec.readCommand}. This sends one named fixed profile with no automatic retry or fallback.`,
    `Candidate semantics have not been validated on SME-105. Source: ${spec.source}${spec.sourceUrl ? ` · ${spec.sourceUrl}` : ""}.`,
  ].join("\n\n");
}

function renderSwitchTest(state) {
  const container = document.getElementById("switch-test-steps");
  if (!container) return;
  const cartSnap = state.cart?.snapshot?.() || null;
  if (switchTest.getState().active && cartSnap) switchTest.observe(cartSnap);
  const st = switchTest.getState();
  const countEl = document.getElementById("switch-test-count");
  if (countEl) countEl.textContent = `${st.completedCount}/${st.totalSteps}`;

  const liveRunning = state.op?.kind === "live" && state.phase === "read";
  const variant = state.op?.variant || selectedLive();
  const statusEl = document.getElementById("switch-test-status");
  if (statusEl) {
    if (st.active) {
      const sec = (st.active.elapsedMs / 1000).toFixed(1);
      statusEl.textContent = `Recording step #${st.active.order} (${st.active.title}) · ${sec}s / ${st.active.holdSeconds}s — tap Stop when finished.`;
    } else if (liveRunning && variant === "ALL") {
      statusEl.textContent = "Live ALL (29 active channels · 5.6 Hz) active — tap Start on a step, perform the action, then tap Stop.";
    } else if (liveRunning) {
      statusEl.textContent = `Live ${variant} active — tap Start on a step, perform the action, then tap Stop.`;
    } else {
      statusEl.textContent = "Select ALL (29 active channels) and tap Start live diagnostics first, then run each step below.";
    }
  }

  const selectAllBtn = document.getElementById("switch-test-select-all");
  if (selectAllBtn) selectAllBtn.hidden = liveRunning || selectedLive() === "ALL";
  const exportBtn = document.getElementById("switch-test-export");
  if (exportBtn) exportBtn.disabled = st.completedCount === 0;
  const clearBtn = document.getElementById("switch-test-clear");
  if (clearBtn) clearBtn.disabled = st.completedCount === 0 && !st.active;

  const byStep = new Map(st.results.map(r => [r.stepId, r]));
  for (const step of SWITCH_TEST_STEPS) {
    const card = container.querySelector(`[data-switch-step="${step.id}"]`);
    if (!card) continue;
    const btn = card.querySelector(".switch-step-btn");
    const resultEl = card.querySelector(".switch-step-result");
    const isActive = st.active?.stepId === step.id;
    const trial = byStep.get(step.id);

    card.dataset.state = isActive ? "active" : trial ? "done" : "idle";
    if (btn) {
      if (isActive) {
        const sec = (st.active.elapsedMs / 1000).toFixed(1);
        const ready = st.active.elapsedMs >= step.holdSeconds * 1000;
        btn.textContent = `Stop · ${sec}s`;
        btn.disabled = false;
        btn.dataset.ready = ready ? "true" : "false";
        btn.className = "switch-step-btn danger";
      } else {
        btn.textContent = trial ? `Re-test (${step.holdSeconds}s)` : `Start (${step.holdSeconds}s)`;
        btn.disabled = !liveRunning || !!st.active;
        btn.dataset.ready = "false";
        btn.className = trial ? "switch-step-btn secondary" : "switch-step-btn primary";
      }
    }
    if (resultEl) {
      if (isActive) {
        resultEl.hidden = false;
        resultEl.dataset.empty = "true";
        resultEl.textContent = `Capturing… ${st.active.sampleCount} watched samples collected`;
      } else if (trial) {
        resultEl.hidden = false;
        resultEl.dataset.empty = trial.diff.bitChanges.length || trial.diff.numericChanges.length ? "false" : "true";
        const dur = (trial.durationMs / 1000).toFixed(1);
        const ecuSpan = Number.isFinite(trial.ecuStartT) && Number.isFinite(trial.ecuEndT)
          ? ` · t=${trial.ecuStartT.toFixed(1)}–${trial.ecuEndT.toFixed(1)}s`
          : "";
        resultEl.textContent = `${dur}s${ecuSpan}: ${trial.summaryText}`;
      } else {
        resultEl.hidden = true;
        resultEl.textContent = "";
      }
    }
  }
}

function initSwitchTestUi() {
  const container = document.getElementById("switch-test-steps");
  if (!container) return;
  container.replaceChildren(...SWITCH_TEST_STEPS.map(step => {
    const card = document.createElement("div");
    card.className = "switch-step-card";
    card.dataset.switchStep = step.id;
    card.dataset.state = "idle";

    const head = document.createElement("div");
    head.className = "switch-step-head";

    const titleWrap = document.createElement("div");
    titleWrap.className = "switch-step-title";
    const strong = document.createElement("strong");
    strong.textContent = `${step.order}. ${step.title}`;
    const ar = document.createElement("span");
    ar.className = "switch-step-ar";
    ar.textContent = step.instructionAr;
    const targets = document.createElement("span");
    targets.className = "switch-step-targets";
    targets.textContent = step.targets.join(" · ");
    titleWrap.append(strong, ar, targets);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "switch-step-btn primary";
    btn.dataset.switchAction = step.id;
    btn.textContent = `Start (${step.holdSeconds}s)`;
    btn.disabled = true;

    head.append(titleWrap, btn);

    const resultEl = document.createElement("p");
    resultEl.className = "switch-step-result";
    resultEl.hidden = true;

    card.append(head, resultEl);
    return card;
  }));

  container.addEventListener("click", event => {
    const btn = event.target.closest("[data-switch-action]");
    if (!btn || btn.disabled) return;
    const stepId = btn.dataset.switchAction;
    const st = switchTest.getState();
    const cartSnap = controller.state.cart?.snapshot?.() || null;
    if (st.active?.stepId === stepId) {
      const trial = switchTest.finishStep(cartSnap);
      if (trial) {
        if (controller.state.archive && !controller.state.archive.closed) {
          controller.state.archive.line(trial.markerLine);
        }
        recordDiagnosticEvent("SWITCH_TEST_STEP", trial, "experiment");
      }
    } else if (!st.active) {
      const started = switchTest.startStep(stepId, cartSnap);
      if (controller.state.archive && !controller.state.archive.closed) {
        controller.state.archive.line(started.markerLine);
      }
      recordDiagnosticEvent("SWITCH_TEST_START", started, "experiment");
    }
    renderSwitchTest(controller.state);
  });

  document.getElementById("switch-test-select-all")?.addEventListener("click", () => {
    chooseLiveSet("ALL");
    renderApp(controller.state);
  });

  document.getElementById("switch-test-clear")?.addEventListener("click", () => {
    switchTest.reset();
    renderSwitchTest(controller.state);
  });

  document.getElementById("switch-test-export")?.addEventListener("click", async () => {
    try {
      const report = switchTest.buildReport({
        recordingId: controller.state.archive?.id || controller.state.lastSession?.recordingId || null,
        variant: controller.state.op?.variant || controller.state.lastSession?.variant || selectedLive(),
        appVersion: APP_VERSION,
        firmware: controller.state.status?.fields?.fw || null,
      });
      const stamp = new Date().toISOString().replaceAll(":", "-").slice(0, 19);
      await saveOrShare(
        new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
        `escortscope-switch-test-${stamp}.json`,
      );
      controller.state.message = `Exported Guided Switch Test report (${report.completedCount}/${report.totalSteps} steps).`;
      renderApp(controller.state);
    } catch (error) {
      controller.state.message = `Switch test export failed: ${error.message}`;
      renderApp(controller.state);
    }
  });
}

function renderApp(state) {
  if (instruments?.active()) {
    instruments.paint();
    if (instruments.active()) return;
  }
  reviewControls.update();
  render(state);
  renderSwitchTest(state);
  if (state.op?.kind !== "live" || !document.getElementById("view-lab").hidden) renderDclCommandExplorer(state);
  choiceSheets?.sync();
}

function handleTransportDisconnect(message = "") {
  const state = controller.state;
  const disconnectOutcome = controller.transportDisconnectOutcome(message);
  const captureInterrupted = !!state.op || !!state.combined?.active;
  const archive = state.archive;
  controller.onDisconnected();
  if (disconnectOutcome.expectedRestart) state.restartDisconnectExpected = true;
  state.recovering = false;
  const recoveryPending = state.link === "reconnecting";
  state.transportStatus = disconnectOutcome.expectedRestart ? "disconnected" : recoveryPending ? "reconnecting"
    : /denied|auth/i.test(message) ? "denied" : "disconnected";
  state.wifiAuthenticated = false;
  if (state.transportStatus === "denied") state.link = "denied";
  if (disconnectOutcome.expectedRestart) {
    state.message = disconnectOutcome.message;
  } else if (recoveryPending) {
    state.message = "Live data link interrupted; reconnect within 30 seconds to resume the session.";
    recordDiagnosticEvent("CAPTURE_LINK_INTERRUPTED", { recordingId: archive?.id || null }, "transport");
  } else if (captureInterrupted) {
    recordDiagnosticEvent("CAPTURE_LINK_LOST", { recordingId: archive?.id || null }, "transport");
  } else if (message) {
    state.message = message;
  }
  renderApp(state);
}

const ignitionReview = createIgnitionReview({ controller, render: renderApp, refreshWarnings, refreshRecordings });
const refreshPendingIgnition = (show, recordings) => ignitionReview.refresh(show, recordings);

function acceptText(chunk) {
  for (const line of buffer.push(chunk)) controller.handleLine(line);
}

const ble = new BleTransport({
  onLine(line) { if (transport === ble && !transportSwitchWork) controller.handleLine(line); },
  onDisconnect() { if (transport === ble && !transportSwitchWork) handleTransportDisconnect(); },
  onError(error) {
    if (transport === ble && !transportSwitchWork) {
      handleTransportDisconnect(`Bluetooth transport failed: ${error?.message || String(error)}`);
    }
  },
});

const wifi = new WifiTransport({
  onLine(line, receivedAt) { if (transport === wifi && !transportSwitchWork) controller.handleLine(line, receivedAt); },
  onDisconnect() { if (transport === wifi && !transportSwitchWork) handleTransportDisconnect(); },
  onError(error) {
    if (transport === wifi && !transportSwitchWork) {
      handleTransportDisconnect(`Wi-Fi transport failed: ${error?.message || String(error)}`);
    }
  },
  onStatus(status) {
    if (transport !== wifi || transportSwitchWork) return;
    controller.state.transportStatus = status;
    renderApp(controller.state);
  },
  onReconnected(metadata) {
    // An explicit Connect owns the identity handshake until it completes.
    // A late native reconnect event must not run a second HELLO/PINS sequence.
    if (transport !== wifi || transportSwitchWork || connectWork || wifiProfileRejectionWork) return;
    if (!nativeWifiProfileMatches(metadata?.profile, wifiConfig())) {
      void rejectMismatchedWifiProfile();
      return;
    }
    if (restoredRecovery && !restoredRecovery.resumeAcknowledged) restoredRecovery.connectionNotified = true;
    controller.onConnected("ESP32 Wi-Fi", "wifi", { reconnected: true, ...metadata });
    void syncRecordingProtection(wifi);
    renderApp(controller.state);
  },
});

function rejectMismatchedWifiProfile() {
  if (wifiProfileRejectionWork) return wifiProfileRejectionWork;
  const message = "Old Wi-Fi bridge profile no longer matches Settings. Connect to the selected bridge again.";
  recordDiagnosticEvent("WIFI_RECONNECTED_PROFILE_REJECTED", { activeCapture: !!controller.state.op }, "error");
  // Revoke the controller's recovery authority synchronously. Otherwise an
  // in-flight foreground reconcile can RESUME the authenticated OLD socket
  // while Android is still waiting for async listener/native teardown.
  if (controller.state.op) controller.abortUnrecoverableRecovery(message);
  else controller.onDisconnected();
  controller.state.transportStatus = "disconnected";
  controller.state.message = message;
  renderApp(controller.state);
  const rejection = wifi.disconnect().then(() => {
    // WifiTransport.disconnect fires its own onDisconnect exactly once.
    // Never invoke handleTransportDisconnect a second time here.
    if (transport === wifi && !transportSwitchWork) {
      controller.state.message = message;
      renderApp(controller.state);
    }
  }).catch(error => {
    recordDiagnosticEvent("WIFI_PROFILE_DISCONNECT_FAILED", { message: String(error?.message || error) }, "error");
    if (transport === wifi && !transportSwitchWork) {
      controller.state.message = message;
      renderApp(controller.state);
    }
  }).finally(() => {
    if (wifiProfileRejectionWork === rejection) wifiProfileRejectionWork = null;
  });
  wifiProfileRejectionWork = rejection;
  return rejection;
}

function demoEnabled() {
  return document.getElementById("demo-toggle").checked;
}

function demoKey() {
  return document.getElementById("demo-capture").value;
}

function updateBluetoothWarning() {
  const warning = document.getElementById("bt-warning");
  if (warning) warning.hidden = configuredTransport() !== "ble" || bluetoothAvailable() || demoEnabled();
  const chooser = document.getElementById("ble-choose-device");
  if (chooser) chooser.hidden = configuredTransport() !== "ble";
  const firmwareHelp = document.getElementById("ble-firmware-help");
  if (firmwareHelp) firmwareHelp.hidden = configuredTransport() !== "ble";
}

/** Simulation is only allowed after the operator deliberately enables Demo mode. */
function simulationSelected() {
  return controller.state.transport === "demo" ||
    (controller.state.link !== "ready" && demoEnabled());
}

function isMemCandidate(candidate) {
  return MEM_EXPERIMENTS.some(experiment => experiment.id === candidate?.variantKey || experiment.id === candidate?.id);
}

async function refreshKoerJournal(existing) {
  try {
    const events = existing ?? await diagnosticHistory();
    document.getElementById("koer-operator-history").textContent = events.filter(e => e.type.startsWith("KOER_")).slice(-40)
      .map(e => `${e.utc} · ${e.type} · ${e.detail.source || "app"} · ${e.detail.action || e.detail.phase || e.detail.type || ""}`).join("\n") || "No operator markers saved.";
  } catch (error) { document.getElementById("koer-operator-history").textContent = `Journal unavailable: ${error.message}`; }
}

function refreshWarnings() {
  return diagnosticHistory("warnings").then(renderWarningHistory)
    .catch(error => { document.getElementById("warning-history").textContent = `Warning history unavailable: ${error.message}`; });
}

function refreshJournal() {
  return recentDiagnosticEvents(100).then(renderEventHistory)
    .catch(error => { document.getElementById("event-history").textContent = `Event journal unavailable: ${error.message}`; });
}

function auditState(state) {
  if (state.op?.variant === "KOER") {
    if (koerGuide.state.sessionId !== state.op.startedAt) { koerGuide.start(state.op.startedAt); koerEvidenceCount = 0; koerBit14EvidenceCount = 0; }
    const evidence = state.cart?.snapshot()?.evidence || [];
    for (; koerEvidenceCount < evidence.length; ++koerEvidenceCount) koerGuide.evidence({ ...evidence[koerEvidenceCount], source: state.op.source });
    while (koerBit14EvidenceCount < (state.ecuStatus?.bit14TransitionCount || 0)) {
      koerGuide.evidence({ type: "IW1_BIT14_TRANSITION", previous: false, value: true, label: "IW1 Bit 14 observed", source: state.op.source });
      koerBit14EvidenceCount += 1;
    }
  }

  state.koerGuide = koerGuide.state;
  if (state.archive?.id && !state.archive.closed) {
    if (trackedArchiveId !== state.archive.id) trackRecording(state.archive);
  } else if (trackedArchiveId && readStorage("eeciv-active-recording-id") === trackedArchiveId) {
    writeStorage("eeciv-active-recording-id", "");
    trackedArchiveId = "";
  }
  if (restoredRecovery?.archive === state.archive && !state.resuming && state.op && state.phase === "read" &&
      /^Live data resumed(?:;|$)/.test(state.message)) {
    restoredRecovery.resumeAcknowledged = true;
  }
  if (restoredRecovery?.archive === state.archive && restoredRecovery.finalizationFailed && !state.op && state.lastSession) {
    state.lastSession.verdict = {
      ...state.lastSession.verdict,
      valid: false,
      status: "INCOMPLETE",
      reasons: [WEBVIEW_RECOVERY_REASON],
      end: state.lastSession.verdict?.end || null,
    };
    state.message = `INCOMPLETE: ${WEBVIEW_RECOVERY_REASON}`;
    restoredRecovery = null;
  }
  if (restoredRecovery?.archive === state.archive && !state.op && state.archive?.closed) restoredRecovery = null;
  persistRecoverySnapshot(state);
  const capturing = !!state.op || !!state.combined?.active;
  if (capturing !== protectedCapture) {
    protectedCapture = capturing;
    if (typeof transport?.setRecording === "function") Promise.resolve(transport.setRecording(capturing)).catch(error => {
      if (capturing) controller.failRecording(`Background recording protection failed: ${error.message}`);
    });
  }
  if (state.link !== previousAudit.link) {
    recordDiagnosticEvent("BLE_STATE", { state: state.link, transport: state.transport || "", deviceName: state.deviceName || "", auth: state.identity.auth || "" }, "bluetooth");
    previousAudit.link = state.link;
  }
  if (state.phase !== previousAudit.phase) {
    recordDiagnosticEvent("OPERATION_STATE", { phase: state.phase, variant: state.op?.variant || "" }, "state");
    previousAudit.phase = state.phase;
  }
  if (state.message && state.message !== previousAudit.message) {
    // CAPTURE_TIMEOUT (reason 16) is the expected end of a bounded live run.
    const error = /failure|failed|error|denied|incomplete|timed out|storage/i.test(state.message);
    recordDiagnosticEvent(error ? "APP_STATE_WARNING" : "APP_MESSAGE", { message: state.message }, error ? "error" : "state");
    previousAudit.message = state.message;
  }
  const session = state.lastSession;
  if (!session?.completedAt) return;
  const key = `${session.variant}:${session.startedAt}:${session.completedAt}`;
  if (key === previousSessionKey) return;
  previousSessionKey = key;
  if (session.variant === "KOER") {
    const evidence = session.ecuEvidence || [];
    for (; koerEvidenceCount < evidence.length; ++koerEvidenceCount) koerGuide.evidence({ ...evidence[koerEvidenceCount], source: session.source });
    koerGuide.finish({ disconnected: session.verdict?.reasons?.includes("link lost"),
    aborted: session.verdict?.end?.reason === 15, timedOut: session.verdict?.end?.reason === 16,
    captureIntegrity: session.verdict?.status });
  }
  const evidence = {
    recordingId: session.recordingId, bridgeStatus: session.bridgeStatus, denial: session.denial, channel: "DCL", source: session.source, hardwareVerified: false, variant: session.variant, kind: session.kind, startedAt: session.startedAt, completedAt: session.completedAt,
    verdict: session.verdict, outcome: session.outcome || null, requestedMode: session.requestedMode, observedModes: session.observedModes,
    dtcVerified: session.dtcVerified, selfTestComplete: session.selfTestComplete,
    dclProbe: session.dclProbe || null,
    integrity: session.integrity, ecuEvidence: session.ecuEvidence,
    codes: session.codes, blocks25: session.blocks25, blocks26: session.blocks26,
    rx: session.verdict?.end?.ro_bytes ?? null, parityRejects: session.parityRejects,
    sequenceGaps: session.sequenceGaps || [], sequenceGapCount: session.sequenceGapCount || 0,
    codeParityRejects: session.codeParityRejects,
  };
  recordDiagnosticEvent("SESSION_RESULT", evidence, "session").then(() => refreshTestHistory());
  if (state.archive?.finished) void state.archive.finished.then(() => refreshRecordings());
  const warning = sessionWarning(session);
  if (warning) recordDiagnosticWarning(`session-${session.variant}-${session.completedAt}`, true, { ...warning, evidence });
  for (const {key, warning} of warningsForDiagnosticSession(session)) recordDiagnosticWarning(key, true, warning);
  // New datasets never resolve older warnings or imply a memory clear.
  refreshWarnings();
  if (session.outcome === "OPERATOR_CONFIRMATION_PENDING") {
    void (async () => {
      await state.archive?.finished;
      await refreshPendingIgnition(true);
    })().catch(error => { state.message = `Could not save confirmation: ${error.message}`; renderApp(state); });
  }
}

async function syncRecordingProtection(activeTransport) {
  const state = controller.state;
  const capturing = !!state.op || !!state.combined?.active;
  protectedCapture = capturing;
  if (typeof activeTransport?.setRecording !== "function") return;
  try {
    await activeTransport.setRecording(capturing);
  } catch (error) {
    if (capturing) controller.failRecording(`Background recording protection failed: ${error.message}`);
  }
}

function auditFreshness(state) {
  const snapshot = state.cart?.snapshot();
  const changes = sensorFreshnessTransitions(snapshot?.pids || {}, previousFreshness, {
    active: (state.op?.kind === "live" && state.phase === "read") || !!state.combined?.active,
    now: Date.now(),
  });
  for (const change of changes) {
    recordDiagnosticEvent("SENSOR_FRESHNESS_CHANGED", {
      name: change.name, pid: change.pid, state: change.state, priorState: change.priorState,
      sampleCount: change.sampleCount, sampleAgeMs: change.ageMs, expectedIntervalMs: change.intervalMs,
      last: change.last,
      variant: state.op?.variant || state.lastSession?.variant || "",
    }, "sensor");
  }
}

function readStorage(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeStorage(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode */ }
}

function trackRecording(archive) {
  trackedArchiveId = archive?.id || "";
  if (trackedArchiveId) writeStorage("eeciv-active-recording-id", trackedArchiveId);
  return archive;
}

let simulatedWifiPassword = "";

function simulatedWifiStorage() {
  return globalThis.__SME105_WIFI_SIMULATED__ === true && !nativeApp();
}

function secureWifiStorageUnavailable() {
  return new Error("Secure native Keystore storage is unavailable.");
}

function validWpa2Password(password) {
  return typeof password === "string" && /^[\x20-\x7E]{8,63}$/.test(password);
}

function wifiSsid() {
  const stored = readStorage("sme105-wifi-ssid");
  return !stored || stored === "SME105_DCL" ? DIRECT_AP_SSID : stored;
}

function configuredTransport() {
  const value = readStorage("sme105-transport");
  return value === "ble" ? "ble" : "wifi";
}

function wifiProfileEditAllowed() {
  // Never mutate the expected bridge profile while a live or recovering
  // native owner can send a reconnected callback for the previous device.
  // Recreated WebViews with an unknown native owner are covered separately
  // by the authenticated-profile check in onReconnected/reconcile/connect.
  return !connectWork && !resumeWork && !transportSwitchWork &&
    !wifiProfileRejectionWork &&
    !controller.state.op && controller.state.phase === "idle" &&
    !["ready", "reconnecting"].includes(controller.state.link) &&
    !wifi.connectionWanted && !wifi.connected && !wifi.reconnecting && !wifi.connecting;
}

async function changeConfiguredTransport(requested, select) {
  const next = requested === "ble" ? "ble" : "wifi";
  const previous = configuredTransport();
  if (next === previous) return;
  if (connectWork || resumeWork || transportSwitchWork || wifiProfileRejectionWork || controller.state.op ||
      controller.state.phase !== "idle") {
    select.value = previous;
    controller.state.message = "Stop the current operation or connection attempt before changing Wi-Fi/Bluetooth.";
    renderApp(controller.state);
    return;
  }
  transportSwitchWork = (async () => {
    const oldTransport = previous === "ble" ? ble : wifi;
    // The native Wi-Fi owner survives UI restarts. Revoke it *before*
    // persisting the new selection so foreground recovery cannot revive it.
    if (!demoEnabled()) await oldTransport.disconnect(previous === "ble" ? { forget: false } : undefined);
    if (transport === oldTransport) {
      transport = null;
      controller.onDisconnected();
    }
    selectedTransport = next;
    writeStorage("sme105-transport", next);
    recordDiagnosticEvent("TRANSPORT_CHANGED", { from: previous, to: next }, "transport");
    controller.state.message = `Transport switched to ${next === "ble" ? "Bluetooth" : "Wi-Fi"}. Tap Connect to start.`;
  })();
  try {
    await transportSwitchWork;
  } catch (error) {
    select.value = previous;
    controller.state.message = `Could not safely switch transport: ${error?.message || String(error)}`;
    recordDiagnosticEvent("TRANSPORT_CHANGE_FAILED", { from: previous, to: next, reason: controller.state.message }, "error");
  } finally {
    transportSwitchWork = null;
    updateBluetoothWarning();
    renderApp(controller.state);
  }
}

function wifiConfig() {
  return {
    mode: "ap",
    ssid: wifiSsid(),
    host: "10.77.13.1",
    ip: "10.77.13.1",
    port: Number(readStorage("sme105-wifi-port") || 8765),
    // Passwords are never persisted in localStorage. A typed value is passed
    // only for this connection; otherwise the native Keystore supplies it.
    password: document.getElementById("wifi-password")?.value || undefined,
  };
}

async function getWifiBridgePasswordMethod(method) {
  if (!nativeApp() || typeof wifi.loadPlugins !== "function") throw secureWifiStorageUnavailable();
  let plugins;
  try { plugins = await wifi.loadPlugins(); }
  catch (error) {
    if (/unavailable|not implemented/i.test(error?.message || "")) throw secureWifiStorageUnavailable();
    throw error;
  }
  const bridge = plugins?.WifiBridge;
  if (!bridge || typeof bridge[method] !== "function") throw secureWifiStorageUnavailable();
  return bridge;
}

async function saveWifiPassword(password) {
  if (!validWpa2Password(password)) throw new Error("Enter a WPA2 passphrase with 8–63 printable ASCII characters.");
  if (simulatedWifiStorage()) {
    simulatedWifiPassword = password;
  } else {
    if (!nativeApp()) throw secureWifiStorageUnavailable();
    if (typeof wifi.savePassword === "function") await wifi.savePassword(password);
    else {
      const bridge = await getWifiBridgePasswordMethod("savePassword");
      await bridge.savePassword({ password });
    }
  }
  await refreshWifiPasswordStatus();
}

async function clearWifiPassword() {
  if (simulatedWifiStorage()) {
    simulatedWifiPassword = "";
  } else {
    if (!nativeApp()) throw secureWifiStorageUnavailable();
    if (typeof wifi.clearPassword === "function") await wifi.clearPassword();
    else {
      const bridge = await getWifiBridgePasswordMethod("clearPassword");
      await bridge.clearPassword();
    }
  }
  await refreshWifiPasswordStatus();
}

async function hasWifiPassword() {
  if (simulatedWifiStorage()) return !!simulatedWifiPassword;
  if (!nativeApp()) throw secureWifiStorageUnavailable();
  let result;
  if (typeof wifi.hasPassword === "function") {
    result = await wifi.hasPassword();
  } else {
    const bridge = await getWifiBridgePasswordMethod("hasPassword");
    result = await bridge.hasPassword();
  }
  return typeof result === "boolean" ? result : !!(result?.hasPassword ?? result?.configured);
}

async function refreshWifiPasswordStatus() {
  try {
    controller.state.wifiPasswordConfigured = await hasWifiPassword();
  } catch {
    controller.state.wifiPasswordConfigured = false;
  }
  renderApp(controller.state);
}

async function reconcileBridgeConnection() {
  if (demoEnabled()) return;
  if (resumeWork) return resumeWork;
  if (connectWork || transportSwitchWork || wifiProfileRejectionWork) return;
  const activeKey = controller.state.transport === "wifi" || controller.state.transport === "ble"
    ? controller.state.transport : configuredTransport();
  const active = activeKey === "ble" ? ble : wifi;
  if (!nativeApp() || active.connecting || typeof active.reconcile !== "function") return;
  if (activeKey === "ble" && !active.connectionWanted) return;
  transport = active;
  controller.state.recovering = true;
  renderApp(controller.state);
  resumeWork = (async () => {
    if (activeKey === "wifi") {
      const nativeStatus = await wifi.getNativeStatus();
      if (connectWork || transportSwitchWork || wifiProfileRejectionWork || transport !== active) return;
      if ((nativeStatus?.connected || nativeStatus?.reconnecting || nativeStatus?.connecting ||
           nativeStatus?.reconnectScheduled) && !nativeWifiProfileMatches(nativeStatus, wifiConfig())) {
        // The user may have changed the SSID while the old Android socket
        // owner was alive. It must never silently take over a different bridge.
        void rejectMismatchedWifiProfile();
        return;
      }
    }
    const result = await active.reconcile();
    if (connectWork || transportSwitchWork || wifiProfileRejectionWork || transport !== active) return;
    recordDiagnosticEvent(`${activeKey.toUpperCase()}_FOREGROUND_CHECK`, { connected: result.connected, reconnected: !!result.reconnected }, activeKey);
    const restoringWifi = !!restoredRecovery && activeKey === "wifi" &&
      !restoredRecovery.resumeAcknowledged && !restoredRecovery.connectionNotified;
    if (result.connected && (!restoredRecovery || activeKey === "ble" || active.authenticated === true)) await syncRecordingProtection(active);
    if (connectWork || transportSwitchWork || wifiProfileRejectionWork || transport !== active) return;
    if (restoringWifi && result.connected && active.authenticated !== true) {
      controller.state.wifiAuthenticated = false;
      controller.state.message = "Wi-Fi is connected but not authenticated; waiting for native recovery";
      return;
    }
    if (result.connected && (result.reconnected || ["disconnected", "reconnecting"].includes(controller.state.link) || restoringWifi)) {
      const connection = result.connection || result.conn || result.device || active.connection || active.device || {};
      const fallbackName = activeKey === "wifi" ? "ESP32 Wi-Fi" : "SME105-DCL";
      if (restoringWifi) restoredRecovery.connectionNotified = true;
      const connectionState = controller.onConnected(connection.name || fallbackName, activeKey, {
        reconnected: restoringWifi ? true : !!result.reconnected,
      });
      if (!connectionState?.reattached) {
        if (activeKey === "wifi") controller.state.transportStatus = connectionState?.resumed ? "connected" : "authenticating";
        controller.state.wifiAuthenticated = activeKey === "wifi" && active.authenticated === true;
        if (controller.state.wifiAuthenticated) controller.state.identity.auth = "OK";
      }
    }
  })().catch(async error => {
    const retryScheduled = activeKey === "wifi" ? !!(wifi.reconnecting || wifi.connecting) : ble.backgroundLink && ble.connectionWanted;
    const liveRecovery = controller.state.link === "reconnecting" && !!controller.state.op;
    const failure = foregroundRecoveryFailure({
      transport: activeKey, error, retryScheduled, liveRecovery,
    });
    controller.state.message = failure.message;
    if (controller.state.link !== "ready") {
      controller.state.transportStatus = failure.transportStatus;
      if (!liveRecovery && !retryScheduled && controller.state.link === "reconnecting") controller.state.link = "disconnected";
    }
    recordDiagnosticEvent(`${activeKey.toUpperCase()}_RECOVERY_FAILED`, { reason: error.message, backgroundReconnectPreserved: failure.backgroundReconnectPreserved }, "error");
  }).finally(() => {
    controller.state.recovering = false;
    resumeWork = null;
    renderApp(controller.state);
  });
  return resumeWork;
}

function connect() {
  if (connectWork) return connectWork;
  if (controller.state.op && controller.state.link === "reconnecting") {
    recordDiagnosticEvent("TRANSPORT_RECOVERY_REQUESTED", { transport: controller.state.transport }, "transport");
    return reconcileBridgeConnection();
  }
  if (resumeWork) {
    // Let the foreground owner finish before deciding whether a new link is needed.
    const wanted = configuredTransport();
    const disconnecting = ["ready", "denied"].includes(controller.state.link);
    return resumeWork.then(() => {
      if (wanted !== configuredTransport() || controller.state.op) return;
      const linked = ["ready", "denied"].includes(controller.state.link);
      if (disconnecting === linked) return connect();
    });
  }
  // Settings changes and Connect clicks share one flight. This prevents a
  // stale Wi-Fi owner from racing the first Bluetooth attempt.
  const action = (async () => {
    if (transportSwitchWork) await transportSwitchWork;
    if (wifiProfileRejectionWork) await wifiProfileRejectionWork;
    return connectOnce();
  })();
  const tracked = action.finally(() => {
    if (connectWork === tracked) connectWork = null;
  });
  connectWork = tracked;
  return tracked;
}

async function connectOnce() {
  if (resumeWork) return resumeWork;
  const button = document.getElementById("connect-btn");
  button.disabled = true;
  recordDiagnosticEvent("TRANSPORT_CONNECT_REQUESTED", { demo: demoEnabled(), transport: configuredTransport() }, "transport");
  try {
    // Never turn an explicit Connect click into a forced stop of a still
    // recoverable vehicle capture; only Stop may end that session.
    if (controller.state.op && controller.state.link === "reconnecting") {
      controller.state.message = "The active recording is reconnecting. Use Stop to end it before starting a new connection.";
      return;
    }
    if (controller.state.link === "ready" || controller.state.link === "denied") {
      await transport?.disconnect();
      return;
    }
    if (demoEnabled()) {
      const response = await fetch(DEMO_FILES[demoKey()]);
      if (!response.ok) throw new Error("demo capture missing");
      const replay = createReplay(await response.text());
      transport = createMockTransport(replay, {
        onText: acceptText,
        onDisconnect() { handleTransportDisconnect(); },
      });
      await transport.connect();
      controller.onConnected("SME105-DCL demo", "demo");
      controller.state.transportStatus = "connected";
      controller.state.wifiAuthenticated = false;
      recordDiagnosticEvent("BLE_DEMO_CONNECTED", { transport: "mock" }, "bluetooth");
      return;
    }
    if (!window.isSecureContext) throw new Error(STR.secureWarning);
    selectedTransport = configuredTransport();
    if (selectedTransport === "wifi") {
      controller.state.transportStatus = "connecting";
      renderApp(controller.state);
      const config = wifiConfig();
      const passwordInput = document.getElementById("wifi-password");
      const typedPassword = passwordInput?.value || "";
      const typedPasswordValid = validWpa2Password(typedPassword);
      if (typedPassword && !typedPasswordValid) {
        passwordInput.setCustomValidity("Enter 8–63 printable ASCII characters.");
        passwordInput.reportValidity();
        controller.state.transportStatus = "disconnected";
        return;
      }
      let passwordConfigured = false;
      try { passwordConfigured = await hasWifiPassword(); } catch { /* Typed valid password still works with a fresh Keystore. */ }
      if (!passwordConfigured && !typedPasswordValid) {
        window.alert("Enter the ESP32 Wi-Fi passphrase in Settings to connect directly.");
        controller.state.transportStatus = "disconnected";
        return;
      }
      transport = wifi;
      if (nativeApp()) {
        const nativeStatus = await wifi.getNativeStatus();
        if (nativeStatus?.connected && nativeStatus?.authenticated &&
            nativeWifiProfileMatches(nativeStatus, config)) {
          // Reuse a genuinely authenticated native session after a WebView
          // recreation, rather than create a second socket and get "busy".
          const existing = await wifi.reconcile();
          if (existing?.connected) {
            const state = controller.onConnected("ESP32 Wi-Fi", "wifi", { reconnected: !!existing.reconnected });
            controller.state.transportStatus = state?.resumed ? "connected" : "authenticating";
            controller.state.wifiAuthenticated = wifi.authenticated === true;
            if (controller.state.wifiAuthenticated) controller.state.identity.auth = "OK";
            recordDiagnosticEvent("WIFI_NATIVE_OWNER_REATTACHED", { authenticated: true }, "wifi");
            await syncRecordingProtection(wifi);
            return;
          }
        }
        const phase = String(nativeStatus?.connectionState ?? "");
        if (nativeStatus?.reconnecting || nativeStatus?.reconnectScheduled ||
            nativeStatus?.attemptInProgress || nativeStatus?.connected ||
            ["connecting", "reconnecting", "disconnecting"].includes(phase)) {
          // 51 failures in the Nov 11 phone journal were this exact stale
          // native reconnect owner. The operator's Connect click explicitly
          // cancels it and waits for teardown before a fresh connection.
          recordDiagnosticEvent("WIFI_MANUAL_RECONNECT_RESET", { previousState: phase || "unknown" }, "wifi");
          await wifi.disconnect();
        }
      }
      const conn = await wifi.connect(config);
      if (typedPasswordValid) {
        passwordInput.value = "";
        controller.state.wifiPasswordConfigured = true;
      }
      const connectionState = controller.onConnected(conn?.name || "ESP32 Wi-Fi", "wifi");
      controller.state.transportStatus = connectionState?.resumed ? "connected" : "authenticating";
      controller.state.wifiAuthenticated = wifi.authenticated === true;
      if (controller.state.wifiAuthenticated) controller.state.identity.auth = "OK";
      recordDiagnosticEvent("WIFI_CONNECTED", { transport: "wifi", deviceName: conn?.name || "ESP32 Wi-Fi", host: config.host, port: config.port }, "wifi");
    } else {
      controller.state.transportStatus = "connecting";
      renderApp(controller.state);
      transport = ble;
      // Native Wi-Fi reconnect intent survives WebView recreation. A Bluetooth
      // selection must revoke that owner even if this JS instance never
      // established Wi-Fi itself.
      if (nativeApp()) await wifi.disconnect();
      const device = await ble.connect();
      controller.onConnected(device.name || "SME105", "ble");
      controller.state.wifiAuthenticated = false;
      recordDiagnosticEvent("BLE_CONNECTED", { transport: window.Capacitor?.isNativePlatform?.() ? "native" : "web-bluetooth", deviceName: device.name || "SME105", mtu: device.mtu ?? null }, "bluetooth");
    }
    await syncRecordingProtection(transport);
  } catch (error) {
    controller.state.message = error?.message || String(error);
    controller.state.transportStatus = /denied|auth/i.test(controller.state.message) ? "denied" : "disconnected";
    if (controller.state.transportStatus === "denied") controller.state.link = "denied";
    recordDiagnosticEvent("TRANSPORT_CONNECT_FAILED", { transport: selectedTransport, message: controller.state.message }, "error");
    renderApp(controller.state);
  } finally {
    button.disabled = false;
    renderApp(controller.state);
  }
}

async function ask(title, body, action) {
  if (controller.state.link !== "ready") {
    controller.state.message = "Connect the bridge before starting a test";
    renderApp(controller.state);
    return;
  }
  if (controller.state.phase !== "idle") {
    controller.state.message = `Bridge is not idle (current phase: ${controller.state.phase})`;
    renderApp(controller.state);
    return;
  }
  const ok = await confirmDialog(title, body);
  if (!ok) return;
  if (controller.state.link !== "ready") {
    controller.state.message = "Bridge disconnected while waiting for confirmation";
    renderApp(controller.state);
    return;
  }
  if (controller.state.phase !== "idle") {
    controller.state.message = `Bridge is busy (current phase: ${controller.state.phase})`;
    renderApp(controller.state);
    return;
  }
  recordDiagnosticEvent("OPERATOR_CONFIRMED_ACTION", { action: title }, "action");
  try {
    const result = await action();
    if (result && result.ok === false) controller.state.message = result.error;
  } catch (error) {
    controller.state.message = error?.message || String(error);
  }
  renderApp(controller.state);
}

function selectedLive() {
  const value = document.getElementById("live-set").value;
  return value === "SMART" || value === "DASH" ? "SMART" : "ALL";
}

function chooseLiveSet(value) {
  document.getElementById("live-set").value = value;
  writeStorage("eeciv-live-set", value);
}

// Muted owner motion, never coupled to diagnostic communication.
function syncOwnerCredit() {
  const video = document.getElementById("owner-credit-video");
  const still = document.getElementById("credit-still");
  if (!video || !still) return;
  const owner = video.parentElement;
  const theme = document.body.dataset.theme === "dark" ? "dark" : "light";
  const poster = `brand/motion/unravel-credit-${theme}.png`;
  if (still.getAttribute("src") !== poster) still.setAttribute("src", poster);
  video.poster = poster;
  const reduce = document.body.classList.contains("reduce-motion") ||
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const ready = document.getElementById("startup-screen")?.hidden;
  if (!ready || document.hidden || instruments?.active() || reduce || !video.canPlayType?.("video/mp4")) {
    owner.dataset.playing = "false";
    if (!video.paused) video.pause();
    return;
  }
  const source = `brand/motion/unravel-credit-${theme}.mp4`;
  if (video.getAttribute("src") !== source) {
    owner.dataset.playing = "false";
    video.setAttribute("src", source);
  }
  video.muted = true;
  if (video.paused) {
    const playing = video.play();
    playing?.catch(() => { owner.dataset.playing = "false"; });
  }
}

function startupStatus(message) {
  const status = document.getElementById("startup-status");
  if (status) status.textContent = message;
}

function finishStartup() {
  const screen = document.getElementById("startup-screen");
  if (screen) screen.hidden = true;
  syncOwnerCredit();
}

function applyDisplayPreferences() {
  const theme = readStorage("eeciv-theme") || "light";
  const effectiveTheme = theme === "system"
    ? (window.matchMedia?.("(prefers-color-scheme: light)").matches ? "light" : "dark")
    : theme;
  document.body.dataset.theme = effectiveTheme;
  document.body.classList.toggle("large-text", readStorage("eeciv-font-size") === "large");
  document.body.classList.toggle("high-contrast", readStorage("eeciv-high-contrast") === "1");
  document.body.classList.toggle("reduce-motion", readStorage("eeciv-reduce-motion") === "1");
  syncOwnerCredit();
}

async function startLive() {
  if (controller.state.review?.active) return { ok: false, error: "Exit offline review before starting a recording" };
  const variant = selectedLive();
  try {
    const archive = trackRecording(await createRecording(variant, error => controller.failRecording(`Recording stopped: ${error.message}`), readStorage("eeciv-unit-system") || "metric"));
    if (controller.state.phase !== "idle" || controller.state.link !== "ready") {
      await archive.finish({ valid: false, reasons: ["Connection changed while opening recording"] });
      return { ok: false, error: "Connect the bridge before starting a recording" };
    }
    for (const line of [controller.state.identity.hello, controller.state.identity.pins, controller.state.status?.raw]) if (line) archive.line(line);
    controller.setArchive(archive);
    const result = variant === "ALL" ? controller.requestAllLive() : controller.requestVehicle(variant);
    if (!result.ok) await archive.finish({ valid: false, reasons: [result.error] });
    await refreshRecordings();
    return result;
  } catch (error) {
    return { ok: false, error: `Cannot start recording: ${error.message}` };
  }
}

async function startVehicleOperation(variant, experimentMetadata = {}) {
  if (controller.state.review?.active) return { ok: false, error: "Exit offline review before starting a vehicle operation" };
  try {
    const archive = trackRecording(await createRecording(variant, error => controller.failRecording(`Recording stopped: ${error.message}`), readStorage("eeciv-unit-system") || "metric", {
      appVersion: APP_VERSION,
      firmwareIdentity: firmwareIdentitySnapshot(),
      ...experimentMetadata,
    }));
    archive.line(`CAPTURE_START variant=${variant} started=${archive.started}`);
    for (const line of [controller.state.identity.hello, controller.state.identity.pins, controller.state.status?.raw]) if (line) archive.line(line);
    if (controller.state.phase !== "idle" || controller.state.link !== "ready") {
      await archive.finish({ valid: false, status: "INCOMPLETE", reasons: ["Bridge connection changed before operation start"] });
      await refreshRecordings();
      return { ok: false, error: "Connect the bridge before starting a vehicle operation" };
    }
    controller.setArchive(archive);
    const result = controller.requestVehicle(variant);
    if (!result.ok) await archive.finish({ valid: false, status: "INCOMPLETE", reasons: [result.error] });
    await refreshRecordings();
    return result;
  } catch (error) {
    return { ok: false, error: `Cannot start recording: ${error.message}` };
  }
}

async function startPassiveCapture(variant) {
  const state = controller.state;
  try {
    const archive = trackRecording(await createRecording(variant, error => controller.failRecording(`Passive capture stopped: ${error.message}`), readStorage("eeciv-unit-system") || "metric", {
      appVersion: APP_VERSION, firmwareIdentity: firmwareIdentitySnapshot(), passive: true,
    }));
    archive.line(`CAPTURE_START variant=${variant} passive=1 zero_tx=${variant === "LISTEN_9600" ? 1 : 0} started=${archive.started}`);
    for (const line of [state.identity.hello, state.identity.pins, state.status?.raw]) if (line) archive.line(line);
    if (state.phase !== "idle" || state.link !== "ready") {
      await archive.finish({ valid: false, status: "INCOMPLETE", reasons: ["Bridge is not connected and idle"] });
      return { ok: false, error: "Connect an idle bridge before passive capture." };
    }
    controller.setArchive(archive);
    const result = controller.requestPassiveCapture(variant);
    if (!result.ok) await archive.finish({ valid: false, status: "INCOMPLETE", reasons: [result.error] });
    await refreshRecordings();
    return result;
  } catch (error) { return { ok: false, error: `Cannot start passive capture: ${error.message}` }; }
}

async function createExperimentRecording(variant, candidate, runMetadata = {}) {
  const metadata = {
    appVersion: APP_VERSION,
    firmwareIdentity: firmwareIdentitySnapshot(),
    experimentCandidateId: candidate?.id || "",
    experimentId: candidate?.id || "",
    commandWord: candidate?.commandWord || "",
    experimentClassification: candidate?.classification || "",
    memExperimentId: runMetadata.experimentId || "",
    procedureId: runMetadata.procedureId || "",
    ...runMetadata,
  };
  const archive = trackRecording(await createRecording(variant, error => controller.failRecording(`Experiment recording stopped: ${error.message}`), readStorage("eeciv-unit-system") || "metric", metadata));
  archive.line(`EXPERIMENT_START candidate=${metadata.experimentCandidateId || metadata.procedureId} variant=${variant} command=${metadata.commandWord || candidate?.commandWord || ""} started=${archive.started}`);
  for (const line of [controller.state.identity.hello, controller.state.identity.pins, controller.state.status?.raw]) if (line) archive.line(line);
  return archive;
}

function candidateNeedsConfirmation(candidate) {
  return candidateRequiresOperatorConfirmation(candidate);
}

function candidateConfirmationText(candidate) {
  const special = {
    CLEAR_DTC: "Clears stored continuous-memory DTCs. Export or write down the codes first.",
    CLEAR_A1: "May clear DCL status flags; its behavior is unverified for this ECU.",
    CLEAR_F4: "May clear DCL error state; its behavior is unverified for this ECU.",
    KOEO_253E: "Runs a key-on/engine-off self-test and may actuate relays and solenoids.",
    KOEO_ALT: "Runs an alternate key-on/engine-off self-test; exact ECU effects are unverified.",
    KOER_253E: "Runs a self-test with the engine running. Keep the car stationary, in neutral, parking brake applied, and hands clear of moving parts.",
    CHANGE_BAUD: "May change ECU DCL speed and desynchronize communication. No automatic baud recovery is provided. Key OFF → wait 10 s → Key ON is REQUIRED after this command to restore CART communication.",
    DMRMAP_TX: "May replace or load an ECU memory-address map. The map and payload are unverified.",
    PIDMAP_TX: "Sends the one-shot 4196 PID-map load. The bridge captures about 5 seconds and does not start a live-data session.",
    STOP_PID_FLOW: "Sends a sequence-dependent control that may terminate an active PID stream.",
    MEMORY_READ: "Experimental memory read: the address map and 22D3 continuation parity are unresolved.",
    MEM_OFF0: "Experimental memory read includes offset zero, which may be reserved rather than RAM.",
    MEM_SINGLE: "Experimental 42F3 request-only read; ECU response behavior is unknown.",
    MEM_PARITY: "Experimental memory read uses 2293 generic VPARITY continuation, which differs from the fixed firmware literal 22D3.",
    OUTPUT_SWITCH_TEST: "Guided EEC-IV KOEO factory diagnostic session. It initiates the self-test protocol and guides manual throttle/pedal inputs while logging raw DCL response. It does not verify actuator cycling unless live evidence supports it.",
    CYLINDER_BALANCE_TEST: "Guided EEC-IV KOER factory diagnostic session. It initiates the self-test protocol and guides manual throttle/pedal inputs while logging raw DCL response. It does not verify fuel-cut sequencing or cylinder identification unless live evidence supports it.",
    GO_OFFLINE: "Ends the diagnostic session and returns ECU bus ownership to autonomous mode. Key OFF → wait 10 s → Key ON is REQUIRED after this command to restore CART communication.",
  }[candidate.id] || "This candidate may change ECU state or initiate a test sequence; the behavior is not validated on this ECU.";
  return [
    `Required vehicle state: ${candidate.requiredEcuState}. Keep the vehicle stationary, in neutral, and the parking brake applied.`,
    special,
    `Candidate: ${candidate.name} (${candidate.commandWord}); classification ${candidate.classification}, risk ${candidate.risk}.`,
    `Transmission is one fixed named operation with no automatic retry or fallback. ${candidate.source}${candidate.sourceUrl ? ` · ${candidate.sourceUrl}` : ""}`,
  ].join("\n\n");
}

async function simulateCandidate(candidate, metadata = {}) {
  if (!simulationSelected()) {
    return { ok: false, error: "Simulation is disabled. Connect a physical bridge or deliberately enable Demo mode." };
  }
  const variant = candidate.variantKey || metadata.variant || `PROCEDURE_${candidate.id}`;
  const archive = await createExperimentRecording(variant, candidate, { ...metadata, simulated: true });
  archive.line(`SIMULATION mode=offline no_bridge_tx=1 candidate=${candidate.id}`);
  archive.line(`TX_SIMULATED envelope=${candidate.envelope?.join(" ") || "procedure runner"}`);
  archive.line("RX_SIMULATED bytes=0 source=synthetic");
  const completedAt = Date.now();
  await archive.finish({ valid: false, status: "SIMULATED", reasons: ["No bridge was connected; this record contains no vehicle transmission."] }, {
    outcome: "SIMULATED", session: { variant, startedAt: archive.started, completedAt },
  });
  const result = {
    candidateId: candidate.id, variant, commandWord: candidate.commandWord, status: "SIMULATED",
    responseBytes: 0, recordingId: archive.id, startedAt: archive.started, completedAt,
    verdict: { valid: false, status: "SIMULATED", reasons: ["No bridge was connected; no vehicle response was observed."] },
  };
  controller.state.experimentResults.push(result);
  controller.state.message = `Simulated ${candidate.name}; no bridge command was transmitted.`;
  renderApp(controller.state);
  await refreshRecordings();
  return { ok: true, simulated: true, result };
}

async function runSingleDclCandidate(candidateId) {
  const candidate = Object.values(EXPERIMENT_CATALOGUE).find(item => item.id === candidateId);
  if (!candidate?.sendable) return;
  if (isMemCandidate(candidate)) return runMemMatrix(candidate.variantKey);
  const demo = simulationSelected();
  const connected = controller.state.link === "ready";
  const compatibility = firmwareCompatibility(candidate, demo ? null : controller.state.status);
  if (connected && !demo && !compatibility.supported) {
    controller.state.message = compatibility.message;
    renderApp(controller.state);
    return;
  }
  if (!connected && !demo) {
    controller.state.message = `Connect an authenticated bridge or deliberately enable Demo mode before transmitting ${candidate.name}. Required vehicle state: ${candidateRequiredStateText(candidate)}.`;
    renderApp(controller.state);
    return;
  }
  const proceed = !candidateNeedsConfirmation(candidate) || await confirmDialog(
    `${candidate.runnerKey ? "Factory procedure" : "Confirm DCL candidate"} · ${candidate.commandWord}`,
    candidate.runnerKey ? `${candidateConfirmationText(candidate)}\n\nThe guide checks bridge safe IDLE before starting, then captures raw bytes until Stop or completion.` : candidateConfirmationText(candidate),
  );
  if (!proceed) {
    controller.state.message = `${candidate.name} was not transmitted. Required vehicle state: ${candidateRequiredStateText(candidate)}. No command was retried.`;
    renderApp(controller.state);
    return;
  }
  if (demo) {
    if (candidate.runnerKey) return simulateCandidate(candidate, { procedureId: candidate.id, variant: candidate.id });
    return simulateCandidate(candidate, { experimentCandidateId: candidate.id, experimentId: candidate.id });
  }
  if (candidate.runnerKey) {
    const result = await controller.startFactoryProcedure(candidate.runnerKey, { createArchive: createExperimentRecording });
    if (!result.ok) controller.state.message = result.error;
    renderApp(controller.state);
    return result;
  }
  const metadata = {
    experimentCandidateId: candidate.id, experimentId: candidate.id,
    commandWord: candidate.commandWord,
  };
  return startVehicleOperation(candidate.variantKey, metadata);
}

async function runLabQueueStep(stepId) {
  const step = labQueueSteps().find(item => item.id === stepId);
  if (!step) return;
  const state = controller.state;
  const stepState = labStepState(step, {
    connected: state.link === "ready",
    busy: state.phase !== "idle" || !!state.combined?.active,
    recovering: !!state.recovering,
    reviewActive: !!state.review?.active,
    fw: state.transport === "demo" ? null : (state.status?.fields?.fw ?? null),
    recordedVariants: state.recordedVariants ?? null,
  });
  if (!stepState.canRun) {
    if (stepState.reason) {
      state.message = stepState.reason;
      renderApp(state);
    }
    return;
  }
  if (step.kind === "passive") {
    const result = await startPassiveCapture(step.variantKey);
    if (!result.ok) state.message = result.error;
    renderApp(state);
    return;
  }
  const candidate = step.catalogueKey ? EXPERIMENT_CATALOGUE[step.catalogueKey] : null;
  if (!candidate) return;
  return runSingleDclCandidate(candidate.id);
}

async function runSelectedCandidateBatch(candidateIds) {
  if (controller.state.candidateBatch?.status === "running") return;
  const selected = candidateIds.map(id => Object.values(EXPERIMENT_CATALOGUE).find(item => item.id === id)).filter(item => item?.sendable && item.variantKey);
  const memCandidates = selected.filter(isMemCandidate);
  const candidates = selected.filter(item => !isMemCandidate(item));
  if (memCandidates.length) {
    controller.state.message = "MEM experiments are specialized reverse-engineering profiles and cannot be run in generic batches. Run individually or use the MEM Comparison workflow.";
  }
  if (!candidates.length) {
    if (memCandidates.length) renderApp(controller.state);
    return;
  }
  const demo = simulationSelected();
  const connected = controller.state.link === "ready";
  if (!connected && !demo) {
    controller.state.message = "Connect an authenticated bridge or deliberately enable Demo mode before running selected candidates. No simulated result was produced.";
    renderApp(controller.state);
    return;
  }
  const confirmCandidate = async candidate => {
    if (!candidateNeedsConfirmation(candidate)) return true;
    const approved = await confirmDialog(
      `Confirm ${candidate.name} · ${candidate.commandWord}`,
      [
        candidateConfirmationText(candidate),
        `Required vehicle state: ${candidateRequiredStateText(candidate)}.`,
        "This confirmation applies only to this command. The next state-changing, self-test, baud/map-writing, engine-running, or experimental command will ask again.",
        "Stop ends the active capture and prevents the next candidate from starting. No command is retried.",
      ].join("\n\n"),
    );
    if (!approved) controller.state.message = `${candidate.name} was skipped because its operator confirmation or required vehicle state was not provided.`;
    renderApp(controller.state);
    return approved;
  };
  if (demo) {
    const results = [];
    controller.state.candidateBatch = { status: "running", startedAt: Date.now(), results, candidateIds, currentId: "", stopRequested: false, error: "", skipped: [] };
    renderApp(controller.state);
    for (const candidate of candidates) {
      if (controller.state.candidateBatch.stopRequested) break;
      controller.state.candidateBatch.currentId = candidate.id;
      const startedAt = Date.now();
      if (!(await confirmCandidate(candidate))) {
        results.push({ candidateId: candidate.id, variant: candidate.variantKey, commandWord: candidate.commandWord, status: "CONFIRMATION_REQUIRED", responseBytes: 0, recordingId: null, error: "Operator confirmation or required vehicle state was not provided.", startedAt, completedAt: Date.now() });
        controller.state.candidateBatch.skipped.push(candidate.id);
        renderApp(controller.state);
        continue;
      }
      const simulated = await simulateCandidate(candidate, { experimentCandidateId: candidate.id, experimentId: candidate.id, batchId: controller.state.candidateBatch.startedAt });
      results.push(simulated.ok ? simulated.result : { candidateId: candidate.id, status: "SIMULATION_BLOCKED", responseBytes: 0, recordingId: null, error: simulated.error, startedAt, completedAt: Date.now() });
    }
    if (controller.state.candidateBatch.skipped.length) {
      controller.state.candidateBatch.error = `${controller.state.candidateBatch.skipped.length} command(s) were skipped because the operator confirmation or required vehicle state was not provided. No command was retried.`;
    }
    controller.state.candidateBatch.status = controller.state.candidateBatch.stopRequested ? "stopped" : controller.state.candidateBatch.error ? "failed" : "complete";
    controller.state.candidateBatch.completedAt = Date.now();
    controller.state.candidateBatch.currentId = "";
    renderApp(controller.state);
    return;
  }
  const outcome = await controller.runCandidateBatch({
    candidateIds,
    createArchive: createExperimentRecording,
    onProgress: () => renderApp(controller.state),
    confirmCandidate,
  });
  if (outcome.error) controller.state.message = outcome.error;
  await refreshRecordings();
  renderApp(controller.state);
}

async function runMemMatrix(experimentId = null) {
  const demo = simulationSelected();
  const connected = controller.state.link === "ready";
  if (!connected && !demo) {
    controller.state.message = "Connect an authenticated bridge or deliberately enable Demo mode before running MEM experiments. No simulated result was produced.";
    renderApp(controller.state);
    return;
  }
  const confirmation = await confirmDialog(
    experimentId ? `Run MEM experiment ${experimentId}` : "Run all MEM experiments",
    "Keep the vehicle stationary, in neutral, parking brake applied, ignition ON, and engine OFF. These memory-read profiles are experimental; the address map is not validated. Each run has a bounded capture, is stored separately in IndexedDB, and can be stopped without retry.",
  );
  if (!confirmation) return;
  if (demo) {
    const ids = experimentId ? [experimentId] : ["MEM", "MEM_OFF0", "MEM_SINGLE", "MEM_PARITY"];
    controller.state.memMatrix.status = "running";
    controller.state.memMatrix.stopRequested = false;
    controller.state.memMatrix.results = controller.state.memMatrix.results.filter(row => !ids.includes(row.experimentId));
    renderApp(controller.state);
    for (const id of ids) {
      if (controller.state.memMatrix.stopRequested) break;
      const candidate = Object.values(EXPERIMENT_CATALOGUE).find(item => item.variantKey === id);
      const simulated = await simulateCandidate(candidate, { experimentId: id, memExperimentId: id, matrixId: "MEM", variant: id });
      controller.state.memMatrix.results.push({
        experimentId: id, variant: id, title: id, status: simulated.ok ? "SIMULATED" : "SIMULATION_BLOCKED", responseBytes: 0, responseHex: "",
        txEnvelope: candidate.envelope, verdict: simulated.result?.verdict || null, recordingId: simulated.result?.recordingId || null,
        error: simulated.error || "",
        startedAt: simulated.result?.startedAt || Date.now(), completedAt: simulated.result?.completedAt || Date.now(),
      });
      controller.state.memMatrix.activeId = "";
      renderApp(controller.state);
    }
    controller.state.memMatrix.status = controller.state.memMatrix.stopRequested ? "stopped" : "complete";
    controller.state.memMatrix.completedAt = Date.now();
    renderApp(controller.state);
    return;
  }
  const outcome = experimentId
    ? await controller.runMemExperiment(experimentId, { createArchive: createExperimentRecording })
    : await controller.runAllMemExperiments({ createArchive: createExperimentRecording });
  if (outcome.error) controller.state.message = outcome.error;
  await refreshRecordings();
  renderApp(controller.state);
}

function firmwareIdentitySnapshot() {
  const status = controller.state.status;
  return {
    identity: status?.identity || "",
    firmwareVersion: status?.fields?.fw || null,
    hello: controller.state.identity.hello || "",
    pins: controller.state.identity.pins || "",
    status: status?.raw || "",
  };
}

async function createDiscoveryRecording(variant, candidate, pass) {
  const archive = trackRecording(await createRecording(
    variant,
    error => controller.failRecording(`Discovery recording stopped: ${error.message}`),
    readStorage("eeciv-unit-system") || "metric",
    {
      discoveryPassId: pass.id,
      discoveryCandidateId: candidate.id,
      commandWord: candidate.commandWord,
      appVersion: APP_VERSION,
      firmwareIdentity: firmwareIdentitySnapshot(),
    },
  ));
  archive.line(`DISCOVERY_PASS id=${pass.id} candidate=${candidate.id} command=${candidate.commandWord}`);
  archive.line(`CAPTURE_START variant=${variant} started=${archive.started}`);
  for (const line of [controller.state.identity.hello, controller.state.identity.pins, controller.state.status?.raw]) if (line) archive.line(line);
  return archive;
}

async function refreshRecordings(existing) {
  const recordings = existing ?? listRecordings();
  const [, all] = await Promise.all([
    reviewControls.refresh({ recordings }),
    Promise.resolve(recordings).catch(() => []),
  ]);
  controller.state.recordedVariants = new Set(all.map(item => item?.variant).filter(Boolean));
  if (wired) renderApp(controller.state);
}

async function downloadSaved(kind) {
  try {
    const id = document.getElementById("saved-recordings").value;
    if (!id) return;
    const blob = controller.state.archive?.id === id
      ? await controller.state.archive.export(kind) : await recordingBlob(id, kind);
    await saveOrShare(blob, `eec-iv-${id.slice(0,19).replaceAll(":", "-")}.${kind === "csv" ? "csv" : "txt"}`);
  } catch (error) {
    document.getElementById("recording-status").textContent = `Export failed: ${error.message}`;
  }
}

function currentUnits() { return readStorage("eeciv-unit-system") || "metric"; }

async function saveFullDiagnostic() {
  const button = document.getElementById("export-diagnostics");
  button.disabled = true;
  try {
    const result = await exportDiagnosticZip({ activeArchive: controller.state.archive, unitSystem: currentUnits() });
    controller.state.message = `Diagnostic ZIP integrity verified · ${result.size.toLocaleString()} bytes · SHA-256 ${result.sha256}`;
    renderApp(controller.state);
  } catch (error) {
    controller.state.message = `Diagnostic ZIP failed: ${error.message}`;
    renderApp(controller.state);
  } finally { button.disabled = false; }
}

let savedTests = [];
function showSavedTest() {
  const event = savedTests[Number(document.getElementById("saved-tests").value)];
  document.getElementById("saved-test-detail").textContent = event
    ? diagnosticTestReport(event).split("\nOriginal saved evidence:")[0] : "No saved diagnostic tests yet.";
}
async function refreshTestHistory(existing) {
  try {
    const events = existing ?? await diagnosticHistory();
    const select = document.getElementById("saved-tests");
    const prior = savedTests[Number(select.value)];
    savedTests = savedDiagnosticTests(events);
    select.replaceChildren(...savedTests.map((event, index) => {
      const probe = event.detail.dclProbe;
      const detail = probe ? `${probe.word} · ${probe.responseBytes ?? "?"} RO bytes` : `${event.detail.codes?.length || 0} codes`;
      const option = new Option(`${new Date(event.detail.completedAt).toLocaleString()} · ${event.detail.variant} · ${detail} · ${event.detail.verdict?.status || "UNKNOWN"}`, index);
      describeRecordingOption(option, event.detail, detail); return option;
    }));
    const index = prior ? savedTests.findIndex(event => event.id === prior.id && event.runId === prior.runId) : -1;
    if (index >= 0) select.value = String(index);
    document.getElementById("export-saved-test").disabled = !savedTests.length;
    document.getElementById("export-all-tests").disabled = !savedTests.length;
    showSavedTest();
  } catch (error) {
    document.getElementById("saved-test-detail").textContent = `Saved tests unavailable: ${error.message}`;
  }
}
async function exportSavedTests(all = false) {
  const selected = all ? savedTests : [savedTests[Number(document.getElementById("saved-tests").value)]].filter(Boolean);
  if (!selected.length) return;
  const stamp = new Date(all ? Date.now() : selected[0].detail.completedAt).toISOString().replaceAll(":", "-");
  try {
    await saveOrShare(new Blob([selected.map(diagnosticTestReport).join("\n\n")], { type: "text/plain" }), `sme105-${all ? "all-tests" : selected[0].detail.variant}-codes-${stamp}.txt`);
  } catch (error) {
    controller.state.message = `Code export failed: ${error.message}`;
    renderApp(controller.state);
  }
}

function restoreLastDiagnosticResult(events, recordings) {
  if (controller.state.op || controller.state.combined?.active || controller.state.lastSession) return;
  const resultEvent = events.filter(event => event.type === "SESSION_RESULT").at(-1);
  if (!resultEvent?.detail) return;
  const detail = { ...resultEvent.detail };
  const recording = recordings.find(item => item.id === detail.recordingId);
  if (recording?.outcome) Object.assign(detail, { outcome: recording.outcome, operatorConfirmation: recording.operatorConfirmation });
  controller.state.lastSession = { ...detail, historical: true, rows: [], pids: {}, mem: {}, rom: null, totalRows: 0 };
  if (detail.dclProbe) controller.state.lastDclProbe = {
    ...detail.dclProbe, variant: detail.variant, startedAt: detail.startedAt,
    completedAt: detail.completedAt, verdict: detail.verdict, rawLines: [],
    recordingId: detail.recordingId || detail.dclProbe.recordingId || null,
    result: {
      variant: detail.variant, verdict: detail.verdict,
      responseBytes: detail.dclProbe.responseBytes, completedAt: detail.completedAt,
    },
  };
  // The persisted verdict belongs to a previous session, not this launch.
  // Preserve its evidence for History/Faults without activating a live warning.
  if (detail.variant === "KOER") Object.assign(koerGuide.state, { phase: "ENDED_UNVERIFIED", sessionId: detail.startedAt, prompt: null, verifiedSuccess: false });
  previousSessionKey = `${detail.variant}:${detail.startedAt}:${detail.completedAt}`;
}

function wire(history = {}) {
  const ownerVideo = document.getElementById("owner-credit-video");
  ownerVideo?.addEventListener("playing", () => { ownerVideo.parentElement.dataset.playing = "true"; });
  ownerVideo?.addEventListener("pause", () => { ownerVideo.parentElement.dataset.playing = "false"; });
  ownerVideo?.addEventListener("error", () => { ownerVideo.parentElement.dataset.playing = "false"; });
  window.matchMedia?.("(prefers-reduced-motion: reduce)").addEventListener?.("change", syncOwnerCredit);
  window.matchMedia?.("(prefers-color-scheme: dark)").addEventListener?.("change", () => {
    if (readStorage("eeciv-theme") === "system") applyDisplayPreferences();
  });
  applyStaticStrings();
  analysisUI = initAnalysisUI();
  mountDiscovery(() => !!(controller.state.op || controller.state.recovering || controller.state.resuming));
  const blockedList = document.getElementById("dcl-probe-blocked");
  blockedList.replaceChildren(...DCL_BLOCKED_CANDIDATES.map(item => {
    const li = document.createElement("li");
    li.textContent = `${item.word} · ${item.label} — ${item.reason}`;
    return li;
  }));
  renderDclCommandExplorer(controller.state);
  wireDclCommandExplorer();
  document.getElementById("about-version").textContent = APP_VERSION;
  selectedTransport = configuredTransport();
  document.getElementById("transport-select").value = selectedTransport;
  if (readStorage("sme105-wifi-mode") === "router") {
    // Old router preference must not send the new one-password flow to STA.
    writeStorage("sme105-wifi-mode", "softap");
    writeStorage("sme105-wifi-ssid", DIRECT_AP_SSID);
  }
  document.getElementById("wifi-ssid").value = wifiSsid();
  document.getElementById("wifi-ip").value = "10.77.13.1";
  document.getElementById("wifi-port").value = readStorage("sme105-wifi-port") || "8765";
  document.getElementById("wifi-ip").readOnly = true;
  document.getElementById("transport-select").addEventListener("change", event => {
    void changeConfiguredTransport(event.target.value, event.target);
  });
  document.getElementById("ble-choose-device").addEventListener("click", () => {
    try {
      ble.forgetRememberedDevice();
      controller.state.message = "Saved Bluetooth device selection cleared. Tap Connect to choose the SME105 bridge.";
      recordDiagnosticEvent("BLE_DEVICE_RESELECT_REQUESTED", {}, "bluetooth");
    } catch (error) {
      controller.state.message = error?.message || String(error);
    }
    renderApp(controller.state);
  });
  document.getElementById("wifi-ssid").addEventListener("change", event => {
    if (!wifiProfileEditAllowed()) {
      event.target.value = wifiSsid();
      controller.state.message = "Disconnect and stop the active operation before changing the Wi-Fi bridge SSID.";
      renderApp(controller.state);
      return;
    }
    writeStorage("sme105-wifi-ssid", event.target.value.trim());
  });
  document.getElementById("wifi-port").addEventListener("change", event => {
    if (!wifiProfileEditAllowed()) {
      event.target.value = readStorage("sme105-wifi-port") || "8765";
      controller.state.message = "Disconnect and stop the active operation before changing the Wi-Fi bridge port.";
      renderApp(controller.state);
      return;
    }
    const port = Number(event.target.value);
    if (Number.isInteger(port) && port >= 1 && port <= 65535) writeStorage("sme105-wifi-port", String(port));
    else event.target.value = readStorage("sme105-wifi-port") || "8765";
  });
  // Purge a token left in browser storage by historical app versions.
  try {
    localStorage.removeItem("sme105-wifi-token");
    localStorage.removeItem("sme105-wifi-token-configured");
  } catch { /* Private mode. */ }
  document.getElementById("wifi-password-save").addEventListener("click", async () => {
    const input = document.getElementById("wifi-password");
    const password = input.value;
    if (!validWpa2Password(password)) {
      input.setCustomValidity("Enter 8–63 printable ASCII characters.");
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    try {
      await saveWifiPassword(password);
      input.value = "";
      controller.state.message = "WPA2 passphrase saved securely.";
    } catch (error) {
      controller.state.message = `Could not save WPA2 passphrase: ${error.message}`;
    }
    renderApp(controller.state);
  });
  document.getElementById("wifi-password").addEventListener("input", event => event.target.setCustomValidity(""));
  document.getElementById("wifi-password-clear").addEventListener("click", async () => {
    try {
      await clearWifiPassword();
      document.getElementById("wifi-password").value = "";
      controller.state.message = "WPA2 passphrase cleared.";
    } catch (error) {
      controller.state.message = `Could not clear WPA2 passphrase: ${error.message}`;
    }
    renderApp(controller.state);
  });
  void refreshWifiPasswordStatus();
  document.getElementById("secure-warning").hidden = window.isSecureContext;
  updateBluetoothWarning();
  const storedDemo = readStorage("eeciv-demo") === "1";
  const storedCapture = readStorage("eeciv-demo-capture");
  const manual = readStorage("eeciv-manual-gearbox") !== "0";
  document.getElementById("manual-gearbox-settings").checked = manual;
  const idleCheck = readStorage("eeciv-idle-check") === "1";
  document.getElementById("idle-check-settings").checked = idleCheck;
  const selectedSet = readStorage("eeciv-live-set");
  if (selectedSet === "SMART" || selectedSet === "DASH") chooseLiveSet("SMART");
  else chooseLiveSet("ALL");
  const selectedGroup = readStorage("eeciv-live-group");
  if (["overview", "engine", "fuel", "temp", "switches", "advanced"].includes(selectedGroup)) document.getElementById("live-group").value = selectedGroup;
  document.getElementById("theme-mode").value = readStorage("eeciv-theme") || "light";
  document.getElementById("unit-system").value = readStorage("eeciv-unit-system") || "metric";
  document.getElementById("font-size").value = readStorage("eeciv-font-size") || "normal";
  document.getElementById("high-contrast").checked = readStorage("eeciv-high-contrast") === "1";
  document.getElementById("reduce-motion").checked = readStorage("eeciv-reduce-motion") === "1";
  applyDisplayPreferences();
  wireKline(history.events);
  void refreshKoerJournal(history.events);
  document.querySelectorAll("[data-operator-marker]").forEach(button => button.addEventListener("click", async () => {
    try { const event = koerGuide.confirm(button.dataset.operatorMarker); if (!await operatorSave) throw new Error("Operator marker was not saved; diagnostic storage failed"); await refreshKoerJournal(); document.getElementById("operator-marker-status").textContent = `Human report saved: ${new Date(event.at).toLocaleTimeString()} · not ECU confirmed`; }
    catch (error) { document.getElementById("operator-marker-status").textContent = error.message; }
  }));
  document.getElementById("listen-9600").addEventListener("click", () => {
    void startPassiveCapture("LISTEN_9600").then(result => { if (!result.ok) controller.state.message = result.error; renderApp(controller.state); });
  });
  document.getElementById("observe-2400").addEventListener("click", () => ask(
    "Start 2400-Baud Bus Observe?",
    "OBSERVE is treated as vehicle-active by firmware. It requires TX2_BENCH to have passed this boot and can be used only once per boot. The firmware enforces both latches. Proceed only with the vehicle stationary and the correct conditions.",
    () => startPassiveCapture("OBSERVE"),
  ));
  document.getElementById("reset-idle-btn").addEventListener("click", () => {
    const result = controller.resetIdle();
    if (!result.ok) controller.state.message = result.error;
    renderApp(controller.state);
  });
  document.querySelectorAll("[data-output-step]").forEach(input => input.addEventListener("change", async () => {
    const at = new Date().toISOString();
    const observation = document.getElementById("output-observation").value.trim();
    const detail = { step: input.dataset.outputStep, checked: input.checked, observation, at, ecuBit14Observed: controller.state.ecuStatus?.selfTestComplete === true };
    await recordDiagnosticEvent("OUTPUT_STATE_CHECK_MARKER", detail, "operator");
    document.getElementById("output-state-log").textContent = `${at} · ${detail.step} ${detail.checked ? "checked" : "cleared"}${observation ? ` · ${observation}` : ""} · human observation, not ECU confirmation`;
  }));
  const storedMode = readStorage("eeciv-stored-code-mode");
  if (storedMode === "0E" || storedMode === "A4") document.getElementById("stored-code-mode").value = storedMode;
  document.getElementById("stored-code-mode").addEventListener("change", (event) => {
    writeStorage("eeciv-stored-code-mode", event.target.value);
  });
  for (const id of ["manual-gearbox-settings"]) document.getElementById(id).addEventListener("change", (event) => {
    const value = event.target.checked;
    document.getElementById("manual-gearbox-settings").checked = value;
    writeStorage("eeciv-manual-gearbox", value ? "1" : "0");
    renderApp(controller.state);
  });
  for (const id of ["idle-check-settings"]) document.getElementById(id).addEventListener("change", (event) => {
    const value = event.target.checked;
    document.getElementById("idle-check-settings").checked = value;
    writeStorage("eeciv-idle-check", value ? "1" : "0");
    renderApp(controller.state);
  });
  const datasetSelect = document.getElementById("live-set");
  const datasetChoices = document.getElementById("dataset-choices");
  if (datasetChoices) {
    datasetChoices.hidden = false;
    datasetSelect.closest("label").hidden = true;
    datasetChoices.addEventListener("click", event => {
      const choice = event.target.closest("button[data-dataset]");
      if (!choice || choice.disabled || datasetSelect.disabled) return;
      datasetSelect.value = choice.dataset.dataset;
      datasetSelect.dispatchEvent(new window.Event("change", { bubbles: true }));
    });
  }
  document.getElementById("live-set").addEventListener("change", event => {
    writeStorage("eeciv-live-set", event.target.value); closeSensorDetails(); renderApp(controller.state);
  });
  document.getElementById("dashboard-density").addEventListener("change", event => {
    setDashboardDensity(event.target.value); renderApp(controller.state);
  });
  document.getElementById('dashboard-columns').addEventListener('change', event => {
    setDashboardColumns(event.target.value); renderApp(controller.state);
  });
  document.getElementById('dashboard-expand').addEventListener('click', () => {
    toggleDashboardFocus(); renderApp(controller.state);
    document.getElementById('dashboard-overview').scrollIntoView?.({ block: 'start' });
  });
  document.getElementById("arrange-dashboard").addEventListener("click", () => {
    if (isDashboardArranging()) endDrag();
    toggleDashboardArrangement(); renderApp(controller.state);
  });
  const pinnedGrid = document.getElementById('pinned-readings');
  let dragging = null;
  pinnedGrid.addEventListener('pointerdown', event => {
    const handle = event.target.closest('[data-drag-pid]');
    const card = handle?.closest('.pinned-card');
    if (!isDashboardArranging() || !card || dragging || event.isPrimary === false || event.button > 0) return;
    event.preventDefault();
    dragging = { pid: card.dataset.pid, pointer: event.pointerId };
    pinnedGrid.setPointerCapture(event.pointerId); card.classList.add('dragging');
  });
  pinnedGrid.addEventListener('pointermove', event => {
    if (!dragging || event.pointerId !== dragging.pointer) return;
    event.preventDefault();
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest('.pinned-card');
    if (target && pinnedGrid.contains(target) && target.dataset.pid !== dragging.pid) {
      reorderPinnedSensor(dragging.pid, target.dataset.pid); renderApp(controller.state);
    }
  });
  const endDrag = () => {
    if (!dragging) return;
    const pointer = dragging.pointer;
    dragging = null;
    pinnedGrid.querySelectorAll('.dragging').forEach(card => card.classList.remove('dragging'));
    if (pinnedGrid.hasPointerCapture(pointer)) pinnedGrid.releasePointerCapture(pointer);
  };
  pinnedGrid.addEventListener('pointerup', endDrag);
  pinnedGrid.addEventListener('pointercancel', endDrag);
  pinnedGrid.addEventListener('lostpointercapture', endDrag);
  pinnedGrid.addEventListener('keydown', event => {
    if (!isDashboardArranging() || !event.target.matches('.pinned-card')) return;
    const offset = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 : ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : 0;
    if (!offset) return;
    event.preventDefault();
    const pins = pinnedSensors(), name = event.target.dataset.pid, target = pins[pins.indexOf(name)+offset];
    if (target) { reorderPinnedSensor(name,target); renderApp(controller.state); event.target.focus(); }
  });
  const sensorChart = document.getElementById('sensor-chart');
  sensorChart.addEventListener('pointerdown', event => { sensorChart.setPointerCapture(event.pointerId); inspectSensorChart(event.clientX); });
  sensorChart.addEventListener('pointermove', event => { if (event.buttons || event.pointerType === 'mouse') inspectSensorChart(event.clientX); });
  document.getElementById("live-group").addEventListener("change", (event) => {
    writeStorage("eeciv-live-group", event.target.value);
    renderApp(controller.state);
  });
  document.getElementById("theme-mode").addEventListener("change", (event) => {
    writeStorage("eeciv-theme", event.target.value); applyDisplayPreferences();
  });
  document.getElementById("unit-system").addEventListener("change", (event) => {
    writeStorage("eeciv-unit-system", event.target.value); renderApp(controller.state);
  });
  document.getElementById("font-size").addEventListener("change", (event) => {
    writeStorage("eeciv-font-size", event.target.value); applyDisplayPreferences();
  });
  document.getElementById("high-contrast").addEventListener("change", (event) => {
    writeStorage("eeciv-high-contrast", event.target.checked ? "1" : "0"); applyDisplayPreferences();
  });
  document.getElementById("reduce-motion").addEventListener("change", (event) => {
    writeStorage("eeciv-reduce-motion", event.target.checked ? "1" : "0"); applyDisplayPreferences();
  });
  document.getElementById("dismiss-onboarding").addEventListener("click", () => {
    writeStorage("sme105-onboarding-dismissed", "1"); document.getElementById("onboarding").hidden = true;
  });
  if (storedDemo) document.getElementById("demo-toggle").checked = true;
  if (storedCapture) document.getElementById("demo-capture").value = storedCapture;
  updateBluetoothWarning();

  document.querySelectorAll("nav button").forEach((button) => {
    button.addEventListener("click", () => {
      showView(button.dataset.view);
      recordDiagnosticEvent("SCREEN_VIEW", { view: button.dataset.view }, "ui");
      if (button.dataset.view === "codes") refreshTestHistory();
      if (button.dataset.view === "log") { refreshWarnings(); refreshJournal(); void analysisUI?.refreshAnalysisRecordings(); }
      renderApp(controller.state);
    });
  });
  document.getElementById("open-recording-review")?.addEventListener("click", () => {
    showView("live");
    recordDiagnosticEvent("SCREEN_VIEW", { view: "live" }, "ui");
    renderApp(controller.state);
    const panel = document.getElementById("offline-review-panel");
    panel.open = true;
    panel.scrollIntoView?.({ block: "start", behavior: "auto" });
  });
  const brandAudio = document.getElementById("brand-sound");
  const brandPreview = document.getElementById("preview-brand-sound");
  const brandSoundStatus = document.getElementById("brand-sound-status");
  brandPreview?.addEventListener("click", async () => {
    if (!brandAudio.paused) { brandAudio.pause(); brandAudio.currentTime = 0; brandPreview.textContent = "Play signature"; return; }
    try {
      brandAudio.volume = .45;
      await brandAudio.play();
      brandPreview.textContent = "Stop preview";
      brandSoundStatus.textContent = "";
    } catch { brandSoundStatus.textContent = "Sound playback unavailable."; }
  });
  brandAudio?.addEventListener("ended", () => { brandPreview.textContent = "Play signature"; });
  const openLabBtn = document.getElementById("open-engineering-lab");
  if (openLabBtn) {
    openLabBtn.addEventListener("click", () => {
      showView("lab");
      recordDiagnosticEvent("SCREEN_VIEW", { view: "lab" }, "ui");
      renderApp(controller.state);
    });
  }
  document.getElementById("connect-btn").addEventListener("click", () => { connect(); });
  document.getElementById("connect-settings").addEventListener("click", () => { connect(); });
  document.getElementById("stop-btn").addEventListener("click", () => controller.requestStop());
  document.getElementById("view-live").addEventListener("click", (event) => {
    const pinButton = event.target.closest("[data-pin-pid]");
    if (pinButton) {
      event.stopPropagation(); toggleSensorPin(pinButton.dataset.pinPid); renderApp(controller.state); return;
    }
    if (isDashboardArranging() && event.target.closest('#pinned-readings')) return;
    const openButton = event.target.closest("[data-open-pid]");
    const metric = event.target.closest(".sensor-hit[data-pid]");
    const pid = openButton?.dataset.openPid || metric?.dataset.pid;
    if (pid) openSensorDetails(controller.state, pid);
  });
  document.getElementById("drawer-close").addEventListener("click", () => {
    closeSensorDetails();
  });
  document.getElementById("sensor-drawer").addEventListener("click", (event) => {
    if (event.target.id === "sensor-drawer") closeSensorDetails();
    const rangeButton = event.target.closest("[data-range]");
    if (rangeButton) {
      for (const button of document.querySelectorAll("[data-range]")) button.setAttribute("aria-pressed", String(button === rangeButton));
      setSensorChartRange(rangeButton.dataset.range);
    }
  });
  document.getElementById("drawer-pin").addEventListener("click", (event) => {
    toggleSensorPin(event.currentTarget.dataset.pinPid); renderApp(controller.state);
  });
  document.getElementById("drawer-export-sensor").addEventListener("click", () => {
    exportSensorCsv(document.getElementById("drawer-export-sensor").dataset.sourcePid, { unitSystem: currentUnits() })
      .catch(error => { controller.state.message = `Sensor export failed: ${error.message}`; renderApp(controller.state); });
  });
  document.getElementById("export-group-btn").addEventListener("click", () => {
    exportGroupCsv(document.getElementById("live-group").value, { unitSystem: currentUnits(), manual: document.getElementById("manual-gearbox-settings").checked })
      .catch(error => { controller.state.message = `Group export failed: ${error.message}`; renderApp(controller.state); });
  });
  for (const id of ["warning-filter", "warning-sensor-filter", "warning-date-filter"]) document.getElementById(id).addEventListener("change", refreshWarnings);
  document.getElementById("export-diagnostics").addEventListener("click", saveFullDiagnostic);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !document.getElementById("sensor-drawer").hidden) {
      closeSensorDetails();
    }
  });
  document.addEventListener("dcl:run-candidate", event => { void runSingleDclCandidate(event.detail?.candidateId); });
  document.addEventListener("dcl:run-selected", event => { void runSelectedCandidateBatch(event.detail?.candidateIds || getSelectedDclCandidates()); });
  document.addEventListener("dcl:run-mem", event => { void runMemMatrix(event.detail?.experimentId); });
  document.addEventListener("dcl:run-mem-all", () => { void runMemMatrix(); });
  document.addEventListener("dcl:stop-mem", () => controller.stopMemExperiments());
  document.addEventListener("dcl:run-procedure", event => { void runSingleDclCandidate(event.detail?.procedureId); });
  document.addEventListener("dcl:procedure-next", () => controller.nextFactoryProcedureStep());
  document.addEventListener("dcl:procedure-stop", () => controller.stopFactoryProcedure());
  document.getElementById("lab-queue-stages")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-lab-step-id]");
    if (!button || button.disabled) return;
    void runLabQueueStep(button.dataset.labStepId);
  });
  document.getElementById("lab-proven-jumps")?.addEventListener("click", (event) => {
    const button = event.target.closest("[data-jump-view]");
    if (!button) return;
    const targetView = button.dataset.jumpView;
    const navBtn = document.querySelector(`nav button[data-view="${targetView}"]`);
    if (navBtn) {
      navBtn.click();
      return;
    }
    showView(targetView);
    recordDiagnosticEvent("SCREEN_VIEW", { view: targetView }, "ui");
    if (targetView === "codes") refreshTestHistory();
    renderApp(controller.state);
  });
  document.getElementById("dcl-stop-selected").addEventListener("click", () => controller.stopCandidateBatch());
  document.addEventListener("dcl:export-experiments", async () => {
    try {
      const archive = await exportAllExperimentsArchive({ appVersion: APP_VERSION, firmwareIdentity: firmwareIdentitySnapshot() });
      await saveOrShare(archive.blob, `sme105-experiments-${new Date().toISOString().replaceAll(":", "-")}.zip`);
      controller.state.message = `Experiment archive integrity verified · SHA-256 ${archive.archiveSha.slice(0, 8)}...`;
      renderApp(controller.state);
    } catch (error) {
      controller.state.message = `Experiment export failed: ${error.message}`;
      renderApp(controller.state);
    }
  });
  document.getElementById("discovery-run").addEventListener("click", async () => {
    if (controller.state.link !== "ready" || controller.state.phase !== "idle" || controller.state.transport === "demo") {
      controller.state.message = "Connect an authenticated physical bridge in safe IDLE before starting discovery.";
      renderApp(controller.state);
      return;
    }
    const confirmed = await confirmDialog(
      "Run supported read-only discovery pass",
      "Confirm all preconditions: the vehicle is stationary, the transmission is in neutral, the parking brake is applied, ignition is ON, and the engine is OFF. This pass sends exactly the eight passive read-only candidates in order: 0E (260E), A4 (26A4), 0381, 005E, 004E, 242E, 22C6, and 271E. No state-changing, self-test, baud, map-writing, or memory-read command is included. MEM experiments are a separate, dedicated MEM Experiment Matrix workflow. Each capture is recorded separately; the pass stops on bridge fault, unsafe status, or connection loss.",
    );
    if (!confirmed) return;
    try {
      const result = await controller.startDiscoveryPass({
        createArchive: createDiscoveryRecording,
        onProgress: () => renderApp(controller.state),
      });
      if (result.error) controller.state.message = result.error;
      await refreshRecordings();
      renderApp(controller.state);
    } catch (error) {
      controller.state.message = `Discovery pass failed: ${error.message}`;
      renderApp(controller.state);
    }
  });
  document.getElementById("discovery-stop").addEventListener("click", () => controller.stopDiscoveryPass());
  document.getElementById("discovery-export").addEventListener("click", async () => {
    const pass = controller.state.discoveryPass;
    try {
      const archive = await exportDiscoveryPassArchive(pass, {
        appVersion: APP_VERSION,
        firmwareIdentity: firmwareIdentitySnapshot(),
      });
      const safeId = String(pass.id || "pass").replace(/[^A-Za-z0-9_-]/g, "-");
      const fileName = `sme105-discovery-${safeId}.zip`;
      await saveOrShare(archive.blob, fileName);
      controller.state.message = `Exported discovery archive ${fileName} (SHA-256 ${archive.archiveSha.slice(0, 8)}...)`;
      renderApp(controller.state);
    } catch (error) {
      controller.state.message = `Discovery export failed: ${error.message}`;
      renderApp(controller.state);
    }
  });
  document.getElementById("read-codes-btn").addEventListener("click", () => {
    const variant = document.getElementById("stored-code-mode").value === "A4" ? "A4" : "0E";
    ask(`${STR.confirmStoredTitle} (${variant})`, `${STR.confirmStoredBody}\n\nSelected request: ${variant}; expected response mode: 26H.`, () => startVehicleOperation(variant));
  });
  document.getElementById("koeo-btn").addEventListener("click", () => ask(
    STR.confirmKoeoTitle, STR.confirmKoeoBody, () => startVehicleOperation("KOEO"),
  ));
  document.getElementById("koer-btn").addEventListener("click", () => ask(
    STR.confirmKoerTitle, STR.confirmKoerBody, () => startVehicleOperation("KOER"),
  ));
  document.getElementById("live-start").addEventListener("click", () => ask(
    STR.confirmLiveTitle, selectedLive() === "SMART" ? STR.confirmSmartBody :
      selectedLive() === "ALL" ? STR.confirmAllLiveBody : STR.confirmLiveBody,
    startLive,
  ));
  document.getElementById("offline-btn").addEventListener("click", () => ask(
    STR.confirmOffTitle, STR.confirmOffBody, () => startVehicleOperation("OFF"),
  ));
  document.getElementById("clear-btn").addEventListener("click", () => ask(
    STR.confirmClearTitle, STR.confirmClearBody, () => startVehicleOperation("CLR"),
  ));
  document.getElementById("reboot-btn").addEventListener("click", () => ask(
    STR.confirmRebootTitle, STR.confirmRebootBody, () => controller.requestReboot(),
  ));
  document.getElementById("live-reboot-btn")?.addEventListener("click", () => ask(
    STR.confirmRebootTitle, STR.confirmRebootBody, () => controller.requestReboot(),
  ));
  document.getElementById("bench-btn").addEventListener("click", () => {
    const result = controller.requestBench();
    if (result && result.ok === false) controller.state.message = result.error;
    renderApp(controller.state);
  });
  const reportExportError = error => { controller.state.message = `Export failed: ${error.message}`; renderApp(controller.state); };
  document.getElementById("export-btn").addEventListener("click", () => exportLog(controller.state).catch(reportExportError));
  document.getElementById("csv-btn").addEventListener("click", () => exportCsv(controller.state).catch(reportExportError));
  document.getElementById("saved-csv").addEventListener("click", () => downloadSaved("csv"));
  document.getElementById("saved-log").addEventListener("click", () => downloadSaved("raw"));
  initSwitchTestUi();
  reviewControls.wire();
  const initialRecordings = refreshRecordings(history.recordings);
  const initialIgnition = refreshPendingIgnition(true, history.recordings).catch(error => { controller.state.message = `Recording storage unavailable: ${error.message}`; renderApp(controller.state); });
  ignitionReview.wire();
  const initialTests = refreshTestHistory(history.events);

  document.getElementById("saved-tests").addEventListener("change", showSavedTest);
  document.getElementById("export-saved-test").addEventListener("click", () => exportSavedTests());
  document.getElementById("export-all-tests").addEventListener("click", () => exportSavedTests(true));
  document.getElementById("demo-toggle").addEventListener("change", () => {
    writeStorage("eeciv-demo", demoEnabled() ? "1" : "0");
    updateBluetoothWarning();
  });
  document.getElementById("demo-capture").addEventListener("change", () => {
    writeStorage("eeciv-demo-capture", demoKey());
  });
  document.getElementById("play-demo").addEventListener("click", async () => {
    document.getElementById("demo-toggle").checked = true;
    writeStorage("eeciv-demo", "1");
    writeStorage("eeciv-demo-capture", demoKey());
    updateBluetoothWarning();
    if (controller.state.link === "ready" || controller.state.link === "denied") {
      await transport?.disconnect();
    }
    await connect();
    showView(demoKey() === "LIVE" ? "live" : "codes");
  });
  let renderPending = false;
  const scheduleRender = () => {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
      renderPending = false;
      renderApp(controller.state);
    });
  };
  instruments = mountCluster({
    getState: () => controller.state,
    stop: () => controller.requestStop(),
    onChange: () => { syncOwnerCredit(); scheduleRender(); },
    setMode: async mode => {
      if (!nativeApp()) return;
      const { BridgeConnection } = await import("../vendor/native-bridge.js");
      await BridgeConnection.instrumentMode({ mode });
    },
  });
  controller.subscribe(state => {
    if (switchTest.getState().active && state.cart) switchTest.observe(state.cart.snapshot());
    scheduleRender();
    auditState(state);
  });
  setInterval(() => {
    controller.tick();
    if (switchTest.getState().active) renderSwitchTest(controller.state);
    void reviewControls.player.tick().catch(error => { controller.state.message = `Playback failed: ${error.message}`; renderApp(controller.state); });
  }, 250);
  setInterval(() => {
    if (controller.state.combined || controller.state.op?.kind === "live" || !document.getElementById("sensor-drawer").hidden) scheduleRender();
    persistRecoverySnapshot(controller.state);
    auditFreshness(controller.state);
  }, 1000);
  document.addEventListener("visibilitychange", () => {
    syncOwnerCredit();
    recordDiagnosticEvent(document.hidden ? "APP_BACKGROUND" : "APP_FOREGROUND", { phase: controller.state.phase }, "lifecycle");
    if (document.hidden) {
      persistRecoverySnapshot(controller.state, true);
      void controller.state.archive?.flush?.();
      reviewControls.player.pause();
      void flushDiagnosticQueue();
      const hasBackgroundRecordingGuard = nativeApp() && typeof transport?.setRecording === "function";
      if (!hasBackgroundRecordingGuard && controller.state.phase !== "idle") {
        recordDiagnosticEvent("BACKGROUND_CAPTURE_STOP_REQUESTED", { reason: "browser/demo left foreground" }, "lifecycle");
        controller.requestStop();
      }
    } else {
      scheduleRender();
      void reconcileBridgeConnection();
    }
  });
  window.addEventListener("sme105-ble-recovery-check", () => {
    controller.tick();
    const state = controller.state;
    if (transport === ble && ble.connectionWanted && ["reconnecting", "disconnected"].includes(state.link) && !state.resuming && !state.recovering) {
      void reconcileBridgeConnection();
    }
  });
  window.addEventListener("sme105-native-resume", () => { syncOwnerCredit(); scheduleRender(); void reconcileBridgeConnection(); });
  window.addEventListener("resize", () => { scheduleRender(); if (!instruments.active()) requestAnimationFrame(refreshDashboardCharts); });
  if ("serviceWorker" in navigator && !window.Capacitor?.isNativePlatform?.()) {
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      controller.state.message = `Offline cache unavailable: ${error.message}`;
      renderApp(controller.state);
    });
  }
  const initialView = new URLSearchParams(window.location.search).get("view") || "live";
  showView(initialView);
  const initialLabSec = new URLSearchParams(window.location.search).get("labSec");
  if (["explorer", "discovery", "mem", "procedures", "bridge", "reference"].includes(initialLabSec)) {
    const section = document.getElementById(`lab-sec-${initialLabSec}`);
    const archiveDrawer = section?.closest("#lab-explorer-archive");
    const workflow = section?.closest(".lab-workflow-card");
    const advanced = section?.closest("#lab-advanced-panel");
    if (archiveDrawer) archiveDrawer.open = true;
    if (workflow) workflow.open = true;
    if (advanced) advanced.open = true;
  }
  renderApp(controller.state);
  wired = true;
  auditState(controller.state);
  const initialWarnings = refreshWarnings();
  void reconcileBridgeConnection();
  return Promise.allSettled([initialRecordings, initialIgnition, initialTests, initialWarnings]);
}

async function boot() {
  applyDisplayPreferences();
  startupStatus("Opening local diagnostic storage…");
  setDiagnosticStorageErrorHandler(error => {
    const message = `Diagnostic journal write failed: ${error.message}`;
    controller.state.message = message;
    if (wired) renderApp(controller.state);
  });
  let history;
  try {
    await startDiagnosticRun();
    const activeRecordingId = nativeApp() ? readStorage("eeciv-active-recording-id") : "";
    if (activeRecordingId) {
      const activeCapture = (await listRecordings()).find(item => item.id === activeRecordingId);
      if (activeCapture && !activeCapture.ended) {
        const recoverySnapshot = readRecoverySnapshot();
        const { BridgeConnection } = await import("../vendor/native-bridge.js");
        const removed = await BridgeConnection.lastTaskRemoval();
        const taskClosed = Number(activeCapture.started) <= removed.at;
        if (!taskClosed && validRecoverySnapshot(recoverySnapshot, activeRecordingId, activeCapture.variant) &&
            (!recoverySnapshot.transport || recoverySnapshot.transport === configuredTransport())) {
          let archive = null;
          try {
            archive = await takeoverRecording(activeRecordingId, error => {
              recordDiagnosticEvent("RECORDING_TAKEOVER_ERROR", { recordingId: activeRecordingId, message: error.message }, "recording");
            });
            archive.line("EVENT webview_recreated controller_state_restored=1");
            await restoreControllerForRecovery(archive, recoverySnapshot);
            writeStorage("eeciv-active-recording-id", activeRecordingId);
            persistRecoverySnapshot(controller.state);
            recordDiagnosticEvent("RECORDING_TAKEN_OVER_FOR_RESUME", {
              recordingId: activeRecordingId, variant: activeCapture.variant,
            }, "recording");
          } catch (error) {
            recordDiagnosticEvent("RECORDING_TAKEOVER_ERROR", { recordingId: activeRecordingId, message: error.message }, "recording");
            try {
              if (archive && !archive.closed) {
                archive.line("EVENT webview_recreated controller_state_restored=0");
                await archive.finish({ valid: false, status: "INCOMPLETE", reasons: [WEBVIEW_RECOVERY_REASON] });
              } else {
                await finalizeUnrestorableRecording(activeRecordingId, activeCapture.variant);
              }
            } catch (finalizeError) {
              recordDiagnosticEvent("RECORDING_RECOVERY_FINALIZE_ERROR", {
                recordingId: activeRecordingId, message: finalizeError.message,
              }, "recording");
            }
            controller.state.op = null;
            controller.state.archive = null;
            controller.state.cart = null;
            controller.state.message = `Could not restore the active recording: ${error.message}`;
          }
        } else {
          try {
            await finalizeUnrestorableRecording(activeRecordingId, activeCapture.variant, taskClosed);
            controller.state.message = taskClosed ? "Recording ended when the app was closed from Recents" : `INCOMPLETE: ${WEBVIEW_RECOVERY_REASON}`;
          } catch (error) {
            recordDiagnosticEvent("RECORDING_RECOVERY_FINALIZE_ERROR", { recordingId: activeRecordingId, message: error.message }, "recording");
            controller.state.message = `Could not finalize the unrestorable recording: ${error.message}`;
          }
        }
      } else {
        clearRecoverySnapshot();
      }
      if (!controller.state.op) {
        writeStorage("eeciv-active-recording-id", "");
        trackedArchiveId = "";
        clearRecoverySnapshot();
      }
    } else {
      clearRecoverySnapshot();
    }
    startupStatus("Restoring saved diagnostic sessions…");
    await recoverInterruptedRecordings();
    const [recordings, events] = await Promise.all([listRecordings(), diagnosticHistory()]);
    history = { recordings, events };
    restoreLastDiagnosticResult(events, recordings);
    for (const item of recordings) if (item.operatorConfirmation && item.session) await reconcileOutcome(item, events);
  }
  catch (error) { controller.state.message = `Diagnostic storage is unavailable: ${error.message}`; }
  window.addEventListener("error", event => {
    recordDiagnosticEvent("UNCAUGHT_ERROR", { message: event.message, source: event.filename, line: event.lineno, stack: event.error?.stack || "" }, "error");
    controller.state.message = `Application error: ${event.message}`;
    if (wired) renderApp(controller.state);
  });
  window.addEventListener("unhandledrejection", event => {
    const error = event.reason;
    recordDiagnosticEvent("UNHANDLED_REJECTION", { message: error?.message || String(error), stack: error?.stack || "" }, "error");
    controller.state.message = `Application task failed: ${error?.message || String(error)}`;
    if (wired) renderApp(controller.state);
  });
  window.addEventListener("pagehide", () => {
    persistRecoverySnapshot(controller.state, true);
    if (nativeApp()) void flushDiagnosticQueue();
    else void closeDiagnosticRun("pagehide");
  });
  startupStatus("Preparing dashboard and saved recordings…");
  wire(history);
  choiceSheets = initChoiceSheets();
  // The recording picker may still be indexing legacy CSVs in the background.
  finishStartup();
}

if (typeof document !== "undefined" && !globalThis.__NO_AUTO_BOOT__) {
  boot().catch(error => {
    startupStatus(`Startup failed: ${error.message}`);
    const retry = document.getElementById("startup-retry");
    if (retry) retry.hidden = false;
  });
}
