import assert from "node:assert/strict";
import test from "node:test";
import {
  EXPERIMENT_CATALOGUE,
  VARIANTS,
  firmwareCompatibility,
} from "../js/protocol.js";
import {
  ECU_MODE_EXIT_GUIDE,
  KEY_CYCLE_RULES,
  LAB_STAGES,
  PROVEN_TAB_LINKS,
  VEHICLE_STATES,
  labQueueSteps,
  labStepState,
} from "../js/lab-plan.js";

test("ECU_MODE_EXIT_GUIDE, KEY_CYCLE_RULES, VEHICLE_STATES, and PROVEN_TAB_LINKS expose complete metadata", () => {
  assert.equal(ECU_MODE_EXIT_GUIDE.length, 3);
  const guideText = ECU_MODE_EXIT_GUIDE.map(rule => rule.text).join("\n");
  assert.match(guideText, /nextMode = FF/);
  assert.match(guideText, /80CE 7F20/);
  assert.match(guideText, /8174/);
  assert.match(guideText, /FC1F/);

  assert.deepEqual(
    Object.keys(KEY_CYCLE_RULES),
    ["none", "cold_before", "same_cycle", "recommended_after", "required_after"],
  );
  for (const rule of Object.values(KEY_CYCLE_RULES)) {
    assert.ok(rule.label && rule.shortLabel && rule.detail && rule.tone);
  }

  assert.deepEqual(
    Object.keys(VEHICLE_STATES),
    ["koeo_stationary", "koeo_or_koer", "koer_stationary"],
  );
  assert.equal(VEHICLE_STATES.koeo_stationary.pill, "Key ON · Engine OFF");

  assert.deepEqual(PROVEN_TAB_LINKS.map(link => link.targetTab), ["live", "codes"]);
  assert.match(PROVEN_TAB_LINKS[0].items.join(" "), /4196→21F6/);
  assert.match(PROVEN_TAB_LINKS[1].items.join(" "), /0291/);
  assert.match(PROVEN_TAB_LINKS[1].items.join(" "), /KOEO_ALT \(2594/);
});

test("LAB_STAGES and labQueueSteps define exact 1..17 sequential ordering with zero duplicates or excluded commands", () => {
  assert.equal(LAB_STAGES.length, 4);
  assert.deepEqual(LAB_STAGES.map(stage => stage.id), ["engine_live_filter", "controlled", "sticky", "completed_discovery"]);

  const steps = labQueueSteps();
  assert.equal(steps.length, 17);
  assert.deepEqual(
    steps.map(step => step.order),
    [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  );
  assert.deepEqual(
    steps.map(step => step.id),
    [
      "PID_SCAN_NEW",
      "ECU_STATUS",
      "STOP_PID_FLOW",
      "CLEAR_A1",
      "CLEAR_F4",
      "CHANGE_BAUD",
      "GO_OFFLINE",
      "PID_SCAN_1",
      "PID_SCAN_2",
      "PID_SCAN_3",
      "PID_SCAN_4",
      "PID_SCAN_5",
      "PIDMAP_23",
      "DMR_RAM1",
      "DMR_RAM2",
      "DMR_RAM3",
      "BOTH",
    ],
  );

  // Zero duplicates across id, variantKey, and catalogueKey.
  assert.equal(new Set(steps.map(step => step.id)).size, steps.length);
  assert.equal(new Set(steps.map(step => step.variantKey)).size, steps.length);
  const catalogueKeys = steps.map(step => step.catalogueKey).filter(Boolean);
  assert.equal(new Set(catalogueKeys).size, catalogueKeys.length);

  // Zero proven daily commands, rejected historical literals, or blocked reference modes.
  const excludedTokens = new Set([
    "260E", "26A4", "KOEO", "KOER", "LIVE", "LIVE2", "LIVE3", "ALL", "CLR", "0291",
    "005E", "004E", "22D3", "466E", "433E", "45F4",
  ]);
  for (const step of steps) {
    assert.ok(!excludedTokens.has(step.id), `Excluded id ${step.id} must not be in queue`);
    assert.ok(!excludedTokens.has(step.variantKey), `Excluded variant ${step.variantKey} must not be in queue`);
    for (const token of excludedTokens) {
      assert.ok(!step.hex.includes(token), `Excluded literal ${token} found in ${step.id} hex ${step.hex}`);
    }
  }
});

test("every catalogueKey exists in EXPERIMENT_CATALOGUE, matches VARIANTS, and aligns minFw with firmwareCompatibility", () => {
  const steps = labQueueSteps();
  for (const step of steps) {
    assert.ok(VARIANTS[step.variantKey], `Missing VARIANTS entry for ${step.variantKey}`);
    assert.ok(KEY_CYCLE_RULES[step.keyCycle], `Unknown keyCycle ${step.keyCycle}`);
    assert.ok(VEHICLE_STATES[step.vehicleState], `Unknown vehicleState ${step.vehicleState}`);

    if (step.kind === "passive") {
      assert.equal(step.catalogueKey, null);
      assert.equal(step.id, "LISTEN_9600");
      assert.equal(step.minFw, 30);
    } else {
      assert.equal(step.kind, "catalogue");
      const entry = EXPERIMENT_CATALOGUE[step.catalogueKey];
      assert.ok(entry, `Missing EXPERIMENT_CATALOGUE entry for ${step.catalogueKey}`);
      assert.equal(step.variantKey, entry.variantKey, `${step.id} variantKey mismatch`);
      assert.equal(step.minFw, entry.requiredFirmwareVersion, `${step.id} minFw mismatch`);
      assert.equal(firmwareCompatibility(entry, step.minFw - 1).supported, false);
      assert.equal(firmwareCompatibility(entry, step.minFw).supported, true);
    }
  }
});

test("Sticky stage contains OFF and CHANGE_BAUD with keyCycle === required_after", () => {
  const stickyStage = LAB_STAGES.find(stage => stage.id === "sticky");
  assert.ok(stickyStage);
  assert.equal(stickyStage.order, 3);
  assert.deepEqual(
    stickyStage.steps.map(step => step.variantKey),
    ["CHANGE_BAUD", "OFF"],
  );
  for (const step of stickyStage.steps) {
    assert.equal(step.keyCycle, "required_after");
  }
});

test("labStepState gates firmware versions, connection, busy, recovering, reviewActive, and recordedVariants", () => {
  const steps = Object.fromEntries(labQueueSteps().map(step => [step.id, step]));

  // Firmware gating: PID_SCAN_NEW requires fw >= 34.
  const low34 = labStepState(steps.PID_SCAN_NEW, { connected: true, fw: 33 });
  assert.equal(low34.supported, false);
  assert.equal(low34.canRun, false);
  assert.match(low34.reason, /v34\+/);
  const ok34 = labStepState(steps.PID_SCAN_NEW, { connected: true, fw: 34 });
  assert.equal(ok34.supported, true);
  assert.equal(ok34.canRun, true);
  assert.equal(ok34.vehicleStateMeta.id, "koer_stationary");

  // Firmware gating: PIDMAP_23 and DMR_RAM1 require fw >= 32.
  for (const id of ["PIDMAP_23", "DMR_RAM1"]) {
    const lowFw = labStepState(steps[id], { connected: true, fw: 31 });
    assert.equal(lowFw.supported, false, `${id} should reject fw 31`);
    assert.equal(lowFw.canRun, false, `${id} should not run on fw 31`);
    assert.match(lowFw.reason, /v32\+/);

    const okFw = labStepState(steps[id], { connected: true, fw: 32 });
    assert.equal(okFw.supported, true, `${id} should support fw 32`);
    assert.equal(okFw.canRun, true, `${id} should run on fw 32`);
    assert.equal(okFw.reason, "");
  }

  // Firmware gating: PID_SCAN_1..5 and DMR_RAM2..3 require fw >= 33.
  for (const id of ["PID_SCAN_1", "PID_SCAN_2", "PID_SCAN_3", "PID_SCAN_4", "PID_SCAN_5", "DMR_RAM2", "DMR_RAM3"]) {
    const lowFw = labStepState(steps[id], { connected: true, fw: 32 });
    assert.equal(lowFw.supported, false, `${id} should reject fw 32`);
    assert.equal(lowFw.canRun, false, `${id} should not run on fw 32`);
    assert.match(lowFw.reason, /v33\+/);

    const okFw = labStepState(steps[id], { connected: true, fw: 33 });
    assert.equal(okFw.supported, true, `${id} should support fw 33`);
    assert.equal(okFw.canRun, true, `${id} should run on fw 33`);
    assert.equal(okFw.reason, "");
  }

  // Disconnected, busy, recovering, and reviewActive states disable running.
  const disconnected = labStepState(steps.ECU_STATUS, { connected: false, fw: 32 });
  assert.equal(disconnected.supported, true);
  assert.equal(disconnected.canRun, false);
  assert.ok(disconnected.reason.length > 0);

  const busy = labStepState(steps.ECU_STATUS, { connected: true, busy: true, fw: 32 });
  assert.equal(busy.supported, true);
  assert.equal(busy.canRun, false);
  assert.ok(busy.reason.length > 0);

  const recovering = labStepState(steps.ECU_STATUS, { connected: true, recovering: true, fw: 32 });
  assert.equal(recovering.supported, true);
  assert.equal(recovering.canRun, false);
  assert.ok(recovering.reason.length > 0);

  const reviewActive = labStepState(steps.ECU_STATUS, { connected: true, reviewActive: true, fw: 32 });
  assert.equal(reviewActive.supported, true);
  assert.equal(reviewActive.canRun, false);
  assert.ok(reviewActive.reason.length > 0);

  // Recorded variants work with Set, Array, and plain Object, plus rule metadata.
  const recSet = labStepState(steps.GO_OFFLINE, {
    connected: true,
    fw: 32,
    recordedVariants: new Set(["OFF"]),
  });
  assert.equal(recSet.recorded, true);
  assert.equal(recSet.canRun, true);
  assert.equal(recSet.keyCycleMeta.id, "required_after");
  assert.equal(recSet.vehicleStateMeta.pill, "Key ON · Engine OFF");

  assert.equal(
    labStepState(steps.PIDMAP_23, { connected: true, fw: 33, recordedVariants: ["PIDMAP_23"] }).recorded,
    true,
  );
  assert.equal(
    labStepState(steps.PIDMAP_23, { connected: true, fw: 33, recordedVariants: { PIDMAP_23: true } }).recorded,
    true,
  );
  assert.equal(
    labStepState(steps.PIDMAP_23, { connected: true, fw: 33, recordedVariants: new Set() }).recorded,
    false,
  );
});
