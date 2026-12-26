import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import {
  ESCORT_16_IB5,
  SHIFT_MODES,
  createSmartShiftStabilizer,
  estimateGear,
  isNearIdleTarget,
  recommendedGearForSpeed,
  shiftSpeedForGear,
  simulateSmartShiftFrame,
  smartShiftAdvice,
} from "../js/smart-shift.js";
import { instrumentsFor, mountCluster } from "../js/cluster.js";

test("IB5 ratios infer gears 1..5 accurately and reject neutral or clutch-in mismatch", () => {
  for (const gear of ESCORT_16_IB5.gears) {
    const speed = 18 * gear;
    const rpm = speed * ESCORT_16_IB5.ratios[gear];
    const est = estimateGear(rpm, speed);
    assert.equal(est.gear, gear);
    assert.equal(est.label, String(gear));
    assert.equal(est.inSync, true);
    assert.equal(est.clutch, false);
  }
  assert.equal(estimateGear(850, 0).gear, 0);
  assert.equal(estimateGear(850, 2).label, "N");
  const clutchIn = estimateGear(1200, 60); // 20 rpm/(km/h) — far below G5
  assert.equal(clutchIn.gear, null);
  assert.equal(clutchIn.clutch, true);
  assert.equal(clutchIn.label, "N");
  assert.equal(estimateGear(NaN, 40).label, "—");
});

test("ECO, LIGHT, and TURBO shift speeds stay synchronized with gear ratios", () => {
  assert.deepEqual(
    [1, 2, 3, 4].map(g => shiftSpeedForGear(g, "eco").upKmh),
    [19, 33, 47, 62]
  );
  assert.deepEqual(
    [1, 2, 3, 4].map(g => shiftSpeedForGear(g, "light").upKmh),
    [23, 43, 64, 85]
  );
  assert.deepEqual(
    [1, 2, 3, 4].map(g => shiftSpeedForGear(g, "turbo").upKmh),
    [44, 82, 122, 163]
  );
  assert.equal(recommendedGearForSpeed(30, "eco"), 2);
  assert.equal(recommendedGearForSpeed(30, "light"), 2);
  assert.equal(recommendedGearForSpeed(30, "turbo"), 1);
  assert.equal(recommendedGearForSpeed(70, "eco"), 5);
  assert.equal(recommendedGearForSpeed(70, "light"), 4);
  assert.equal(recommendedGearForSpeed(70, "turbo"), 2);
});

test("smartShiftAdvice reacts to mode, high load uphill boost, throttle lift, and over-rev guard", () => {
  // G2 @ 33 km/h -> ~2280 rpm: upshift in ECO, hold in LIGHT & TURBO
  const g2Eco = smartShiftAdvice({ rpm: 33 * 69.1, speedKmh: 33, load: 35, apt: 0, mode: "eco" });
  assert.equal(g2Eco.gear, 2);
  assert.equal(g2Eco.action, "up");
  assert.equal(g2Eco.targetGear, 3);
  assert.equal(g2Eco.badge, "↑ SHIFT G3");

  const g2Light = smartShiftAdvice({ rpm: 33 * 69.1, speedKmh: 33, load: 35, apt: 0, mode: "light" });
  assert.equal(g2Light.action, "hold");
  assert.equal(g2Light.badge, "↑G3 @ 43");

  // Load boost uphill in ECO raises G2 upshift RPM so 2280 rpm holds instead of shifting early
  const g2Uphill = smartShiftAdvice({ rpm: 33 * 69.1, speedKmh: 33, load: 80, apt: 0, mode: "eco" });
  assert.equal(g2Uphill.action, "hold");
  assert.ok(g2Uphill.nextUpRpm > SHIFT_MODES.eco.upRpm[2]);

  // Throttle closure suppresses upshift suggestion
  const closed = smartShiftAdvice({ rpm: 5750, speedKmh: 45, load: 40, apt: -1, mode: "turbo" });
  assert.notEqual(closed.action, "up");

  // Turbo upshift in G2 @ 82 km/h (5666 rpm)
  const g2Turbo = smartShiftAdvice({ rpm: 82 * 69.1, speedKmh: 82, load: 75, apt: 0, mode: "turbo" });
  assert.equal(g2Turbo.gear, 2);
  assert.equal(g2Turbo.action, "up");
  assert.equal(g2Turbo.targetGear, 3);

  // Downshift suggested when lugging G4 @ 38 km/h (1292 rpm) in LIGHT -> G3 landing ~1744 rpm
  const lug = smartShiftAdvice({ rpm: 38 * 34.0, speedKmh: 38, load: 45, apt: 0, mode: "light" });
  assert.equal(lug.gear, 4);
  assert.equal(lug.action, "down");
  assert.equal(lug.targetGear, 3);
  assert.equal(lug.badge, "↓ DOWN G3");
});

test("simulation loop stays mechanically synced across ECO, LIGHT, and TURBO", () => {
  for (const mode of ["eco", "light", "turbo"]) {
    const rest = simulateSmartShiftFrame(0, mode);
    assert.equal(rest.speed, 78);
    assert.equal(estimateGear(rest.rpm, rest.speed).gear, 3);
    for (const ms of [1000, 3500, 6500, 9500, 12000, 15000]) {
      const f = simulateSmartShiftFrame(ms, mode);
      assert.ok(f.rpm >= 850 && f.rpm <= ESCORT_16_IB5.redlineRpm);
      const advice = smartShiftAdvice({ rpm: f.rpm, speedKmh: f.speed, load: f.load, apt: f.apt, mode });
      assert.equal(advice.gear, f.gear, `${mode} @ ${ms}ms gear mismatch`);
    }
  }
});

test("cluster UI cycles ECO / LIGHT / TURBO and stays fail-closed when disconnected", () => {
  const dom = new JSDOM(readFileSync(new URL("../index.html", import.meta.url), "utf8"), { url: "http://localhost/" });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.localStorage = dom.window.localStorage;
  const el = id => document.getElementById(id);
  const panel = el("cluster");
  panel.showModal = () => { panel.open = true; };
  panel.close = () => { panel.open = false; };
  const state = { link: "disconnected", op: null, cart: { snapshot: () => ({ pids: {} }) } };
  const ui = mountCluster({ getState: () => state, onChange: () => {}, setMode: async () => {}, stop: () => {} });
  try {
    el("cluster-open").click();
    assert.equal(instrumentsFor(state, Date.now(), 0).smartShift, null);
    assert.equal(el("ic-gear").textContent, "—");
    assert.equal(el("ic-mode").textContent, "LIGHT");

    el("ic-preview").click();
    // Static preview is G3 @ 78 km/h (3580 rpm)
    assert.equal(el("ic-gear").textContent, "G3");
    assert.equal(document.querySelector("#ic-speed .ic-number").textContent, "78");
    assert.equal(el("ic-shift").textContent, "↑ SHIFT G4"); // LIGHT G3 up @ 64 km/h (2950 rpm)

    // Cycle LIGHT -> TURBO: same G3 @ 78 km/h (3580 rpm) is now HOLD until 122 km/h!
    el("ic-mode").click();
    assert.equal(el("ic-mode").textContent, "TURBO");
    assert.equal(panel.dataset.shiftMode, "turbo");
    assert.equal(el("ic-shift").textContent, "↑G4 @ 122");
    assert.equal(localStorage.getItem("escort-shift-mode"), "turbo");

    // Cycle TURBO -> ECO: same G3 @ 78 km/h is UPSHIFT G4
    el("ic-mode").click();
    assert.equal(el("ic-mode").textContent, "ECO");
    assert.equal(el("ic-shift").textContent, "↑ SHIFT G4");

    // Manual RPM alert override still keeps live gear badge synced
    el("ic-target").click();
    assert.equal(el("ic-target").textContent, "Alert 2000");
    assert.equal(el("ic-gear").textContent, "G3");
    assert.equal(el("ic-shift").textContent, "↑ SHIFT · RPM");
  } finally {
    if (ui.active()) el("ic-back").click();
    dom.window.close();
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.localStorage;
  }
});

test("DSDRPM neutral guard blocks rolling-idle false gears while preserving loaded low-RPM gear", () => {
  assert.equal(isNearIdleTarget({ rpm: 1096, dsdrpm: 880, apt: -1, load: 16 }), true);
  assert.equal(isNearIdleTarget({ rpm: 832, dsdrpm: 880, apt: 0, load: 49 }), false);

  const rollingNeutral = smartShiftAdvice({ rpm: 1096, speedKmh: 9.0, dsdrpm: 880, apt: -1, load: 16, mode: "light" });
  assert.equal(rollingNeutral.gear, null);
  assert.equal(rollingNeutral.gearLabel, "N");
  assert.equal(rollingNeutral.clutch, true);

  const loadedG2 = smartShiftAdvice({ rpm: 832, speedKmh: 11.8, dsdrpm: 880, apt: 0, load: 49, mode: "light" });
  assert.equal(loadedG2.gear, 2);
  assert.equal(loadedG2.inSync, true);
});

test("smart-shift stabilizer rejects short ratio glitches, applies RPM hysteresis, and switches modes instantly", () => {
  const stab = createSmartShiftStabilizer();
  // Start in N (moving out of sync)
  let out = stab.update({ rpm: 1100, speedKmh: 20, dsdrpm: 880, apt: -1, load: 16, mode: "light", nowMs: 1000 });
  assert.equal(out.gearLabel, "N");

  // Brief 200ms G2 glitch must NOT flip out of N
  out = stab.update({ rpm: 1500, speedKmh: 22, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: 1100 });
  out = stab.update({ rpm: 1500, speedKmh: 22, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: 1300 });
  assert.equal(out.gearLabel, "N");

  // Sustained G2 for >=500ms commits cleanly
  for (const t of [1500, 1700, 1900, 2100, 2300]) {
    out = stab.update({ rpm: 1520, speedKmh: 22, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: t });
  }
  assert.equal(out.gear, 2);

  // RPM oscillating across LIGHT G2 upshift (3000 rpm) stays stable without rapid flicker
  for (const t of [2400, 2600, 2800, 3000, 3200, 3400, 3600, 3800, 4000, 4200, 4400, 4600, 4800]) {
    out = stab.update({ rpm: 3060, speedKmh: 44.3, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: t });
  }
  assert.equal(out.action, "up");
  // Drop slightly below 3000 (2940 rpm) — inside 180 rpm hysteresis band, stays "up"
  out = stab.update({ rpm: 2940, speedKmh: 42.5, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: 4950 });
  out = stab.update({ rpm: 2940, speedKmh: 42.5, dsdrpm: 880, apt: 0, load: 40, mode: "light", nowMs: 5150 });
  assert.equal(out.action, "up");

  // Mode toggle responds immediately without waiting for dwell
  out = stab.update({ rpm: 2940, speedKmh: 42.5, dsdrpm: 880, apt: 0, load: 40, mode: "turbo", nowMs: 5250 });
  assert.equal(out.action, "hold");
  assert.equal(out.modeLabel, "TURBO");
});

test("DASH is removed from Live UI selectors while SMART remains available", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /<option value="DASH">/);
  assert.doesNotMatch(html, /data-dataset="DASH"/);
  assert.match(html, /<option value="SMART">/);
  assert.match(html, /data-dataset="SMART"/);
  assert.match(html, /id="live-reboot-btn"/);
  const appSrc = readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
  assert.doesNotMatch(appSrc, /instruments\?\.open\(\)/);
});
