import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SWITCH_TEST_STEPS,
  createSwitchTestRunner,
  diffSwitchWindow,
  formatMarkerLine,
  snapshotChannels,
} from "../js/switch-test.js";
import {
  CONFIRMED_BIT_CARDS,
  confirmedBitCard,
  confirmedBitText,
  confirmedBitValue,
} from "../js/confirmed-bits.js";
import { dashboardChannels, dashboardSensor, dashboardSensors } from "../js/dashboard-layout.js";
import { formattedReading } from "../js/display-format.js";
import { chartPoints } from "../js/chart-series.js";
import { parseLine } from "../js/protocol.js";
import { createSession, noteSessionLine, sessionVerdict } from "../js/session.js";

function makeCart(seriesMap) {
  const pids = {};
  for (const [name, samples] of Object.entries(seriesMap)) {
    const last = samples[samples.length - 1];
    pids[name] = {
      name,
      samples,
      summary: last ? { n: samples.length, last: last.value, rawLast: last.raw } : null,
    };
  }
  return { pids };
}

test("SWITCH_TEST_STEPS defines 5 focused steps excluding already-confirmed switches", () => {
  assert.equal(SWITCH_TEST_STEPS.length, 5);
  const ids = new Set(SWITCH_TEST_STEPS.map((s) => s.id));
  assert.equal(ids.size, 5);
  assert.equal(ids.has("steering"), false);
  assert.equal(ids.has("throttle_blip"), false);
  assert.equal(ids.has("clutch"), false);
  assert.equal(ids.has("gear"), false);
  SWITCH_TEST_STEPS.forEach((s, idx) => {
    assert.equal(s.order, idx + 1);
    assert.ok(s.instructionAr.length > 5);
    assert.ok(s.holdSeconds >= 5);
  });
});

test("CONFIRMED_BIT_CARDS expose all 6 confirmed flags with accurate bit extraction, labels, charts and layout scoping", () => {
  assert.equal(CONFIRMED_BIT_CARDS.length, 6);
  // Fuel pump (BITMAP_0 b7)
  assert.equal(confirmedBitValue("FLAG_FUEL_PUMP", 0x800), 0);
  assert.equal(confirmedBitValue("FLAG_FUEL_PUMP", 0x880), 1);
  assert.equal(formattedReading("FLAG_FUEL_PUMP", 0x880).text, "ON");
  assert.equal(formattedReading("FLAG_FUEL_PUMP", 0x800).text, "OFF");
  // Canister purge (BITMAP_0 b10)
  assert.equal(formattedReading("FLAG_CANISTER_PURGE", 0xc80).text, "ACTIVE");
  assert.equal(formattedReading("FLAG_CANISTER_PURGE", 0x880).text, "OFF");
  // Power steering (BITMAP_1 b1)
  assert.equal(formattedReading("FLAG_PSP", 0x012).text, "ACTIVE");
  assert.equal(formattedReading("FLAG_PSP", 0x010).text, "IDLE");
  // Decel / Overrun (BITMAP_1 b5)
  assert.equal(formattedReading("FLAG_DECEL_OVERRUN", 0x030).text, "ACTIVE");
  assert.equal(formattedReading("FLAG_DECEL_OVERRUN", 0x010).text, "OFF");
  // FMEM MAF (b3) and IAT (b5)
  assert.equal(formattedReading("FLAG_MAF_FMEM", 0x0a).text, "FAULT");
  assert.equal(formattedReading("FLAG_MAF_FMEM", 0x02).text, "OK");
  assert.equal(formattedReading("FLAG_IAT_FMEM", 0x22).text, "FAULT");
  assert.equal(formattedReading("FLAG_IAT_FMEM", 0x02).text, "OK");

  // Chart points emit clean 0 / 1 timeline
  const pts = chartPoints([
    { t: 1, value: 0x010 },
    { t: 2, value: 0x030 },
    { t: 3, value: 0x010 },
  ], "FLAG_DECEL_OVERRUN", "full");
  assert.deepEqual(pts.map((p) => p.value), [0, 1, 0]);

  // Layout scoping: included in ALL, SMART, LIVE2; excluded from LIVE, LIVE3, DASH
  for (const variant of ["ALL", "SMART", "LIVE2"]) {
    const ch = dashboardChannels(variant);
    for (const card of CONFIRMED_BIT_CARDS) {
      assert.ok(ch.includes(card.name), `${variant} should include ${card.name}`);
      assert.equal(dashboardSensor(card.name)?.source, card.source);
    }
    assert.ok(dashboardSensors("switches", variant).some((s) => s.name === "FLAG_FUEL_PUMP"));
    assert.ok(dashboardSensors("engine", variant).some((s) => s.name === "FLAG_DECEL_OVERRUN"));
  }
  for (const variant of ["LIVE", "LIVE3", "DASH"]) {
    const ch = dashboardChannels(variant);
    for (const card of CONFIRMED_BIT_CARDS) {
      assert.equal(ch.includes(card.name), false, `${variant} must not include ${card.name}`);
    }
  }
  assert.equal(confirmedBitCard("MISSING"), null);
  assert.equal(confirmedBitText("FLAG_FUEL_PUMP", NaN), "—");
});

test("diffSwitchWindow detects A/C bit flips (BITMAP_0 b11 1→0, b9 0→1, BITMAP_1 b2 0→1) and voltage/ISC shifts", () => {
  const before = snapshotChannels(makeCart({
    BITMAP_0: [{ t: 10.0, raw: 0x880, value: 0x880 }],
    BITMAP_1: [{ t: 10.0, raw: 0x010, value: 0x010 }],
    FMEM_FLAGS: [{ t: 10.0, raw: 0x02, value: 0x02 }],
    INDS: [{ t: 10.0, raw: 1023, value: 1023 }],
    VBAT: [{ t: 10.0, raw: 216, value: 13.5 }],
    ISCDTY: [{ t: 10.0, raw: 840, value: 41.0 }],
  }));
  const observed = {
    BITMAP_0: [
      { t: 11.0, raw: 0x080, value: 0x080 },
      { t: 12.0, raw: 0x280, value: 0x280 },
    ],
    BITMAP_1: [
      { t: 11.0, raw: 0x014, value: 0x014 },
      { t: 12.0, raw: 0x014, value: 0x014 },
    ],
    FMEM_FLAGS: [{ t: 11.0, raw: 0x02, value: 0x02 }],
    INDS: [{ t: 11.0, raw: 1023, value: 1023 }],
    VBAT: [{ t: 11.0, raw: 208, value: 13.0 }],
    ISCDTY: [{ t: 11.0, raw: 1024, value: 50.0 }],
  };
  const diff = diffSwitchWindow(before, observed);
  const b0b9 = diff.bitChanges.find((b) => b.channel === "BITMAP_0" && b.bit === 9);
  const b0b11 = diff.bitChanges.find((b) => b.channel === "BITMAP_0" && b.bit === 11);
  const b1b2 = diff.bitChanges.find((b) => b.channel === "BITMAP_1" && b.bit === 2);
  assert.equal(b0b9?.transition, "0→1");
  assert.equal(b0b11?.transition, "1→0");
  assert.equal(b1b2?.transition, "0→1");
  assert.equal(diff.numericChanges.find((n) => n.channel === "VBAT")?.peakDelta, -0.5);
  assert.equal(diff.numericChanges.find((n) => n.channel === "ISCDTY")?.peakDelta, 9);
});

test("createSwitchTestRunner captures momentary mid-window pulse even after release before Stop", () => {
  let clock = 1000;
  const runner = createSwitchTestRunner({ now: () => clock });
  const cart1 = makeCart({
    BITMAP_0: [{ t: 20.0, raw: 0x880, value: 0x880 }],
    ISCDTY: [{ t: 20.0, raw: 840, value: 41.0 }],
    INDS: [{ t: 20.0, raw: 1023, value: 1023 }],
  });
  const started = runner.startStep("ac_on", cart1);
  assert.equal(started.stepId, "ac_on");
  assert.match(started.markerLine, /^EVENT switch_test phase=start step=ac_on ecu_t=20$/);

  clock = 3500;
  const cart2 = makeCart({
    BITMAP_0: [
      { t: 20.0, raw: 0x880, value: 0x880 },
      { t: 21.2, raw: 0x280, value: 0x280 },
      { t: 22.4, raw: 0x880, value: 0x880 },
    ],
    ISCDTY: [
      { t: 20.0, raw: 840, value: 41.0 },
      { t: 21.3, raw: 1110, value: 54.2 },
      { t: 22.5, raw: 860, value: 42.0 },
    ],
    INDS: [
      { t: 20.0, raw: 1023, value: 1023 },
      { t: 22.4, raw: 1023, value: 1023 },
    ],
  });
  runner.observe(cart2);

  clock = 6200;
  const trial = runner.finishStep(cart2);
  assert.equal(trial.durationMs, 5200);
  const fan = trial.diff.bitChanges.find((b) => b.channel === "BITMAP_0" && b.bit === 9);
  assert.equal(fan?.transition, "0→1→0");
  assert.equal(trial.diff.numericChanges.find((n) => n.channel === "ISCDTY")?.peak, 54.2);

  const report = runner.buildReport({ recordingId: "rec-1", variant: "ALL", appVersion: "2.13.0", firmware: "40" });
  assert.equal(report.schema, "escortscope-switch-test-v1");
  assert.equal(report.completedCount, 1);
  assert.equal(report.totalSteps, 5);
});

test("INDS change of even 1 count is flagged and quiet baseline reports no changes", () => {
  let clock = 5000;
  const runner = createSwitchTestRunner({ now: () => clock });
  const baseCart = makeCart({
    BITMAP_0: [{ t: 1.0, raw: 0x880, value: 0x880 }],
    BITMAP_1: [{ t: 1.0, raw: 0x010, value: 0x010 }],
    INDS: [{ t: 1.0, raw: 1023, value: 1023 }],
  });
  runner.startStep("baseline", baseCart);
  clock = 15000;
  const quiet = runner.finishStep(makeCart({
    BITMAP_0: [{ t: 1.0, raw: 0x880, value: 0x880 }, { t: 11.0, raw: 0x880, value: 0x880 }],
    BITMAP_1: [{ t: 1.0, raw: 0x010, value: 0x010 }, { t: 11.0, raw: 0x010, value: 0x010 }],
    INDS: [{ t: 1.0, raw: 1023, value: 1023 }, { t: 11.0, raw: 1023, value: 1023 }],
  }));
  assert.equal(quiet.summaryText, "No bit or major sensor changes detected");

  runner.startStep("blower", baseCart);
  clock = 20000;
  const blower = runner.finishStep(makeCart({
    INDS: [{ t: 1.0, raw: 1023, value: 1023 }, { t: 16.0, raw: 12, value: 12 }],
  }));
  assert.equal(blower.diff.numericChanges.find((n) => n.channel === "INDS")?.peakDelta, -1011);
});

test("EVENT switch_test marker lines parse safely and never invalidate sessionVerdict", () => {
  const session = createSession();
  const lines = [
    "EVENT session=READ_CANDIDATE variant=ALL",
    "RX t_us=100 byte=00",
    formatMarkerLine({ phase: "start", stepId: "ac_on", ecuT: 12.345 }),
    "RX t_us=200 byte=00",
    formatMarkerLine({ phase: "end", stepId: "ac_on", ecuT: 22.5, durationMs: 10155, summary: "BITMAP_0 b11 1→0" }),
    "END reason=15 DE=LOW ro_bytes=2 ro_lost=0 uart_errors=0",
  ];
  for (const line of lines) {
    const parsed = parseLine(line);
    if (line.startsWith("EVENT switch_test")) assert.equal(parsed.type, "event");
    noteSessionLine(session, parsed);
  }
  const verdict = sessionVerdict(session, { variant: "ALL" });
  assert.equal(verdict.valid, true);
  assert.equal(verdict.status, "VALID");
});

test("Live view HTML exposes 5-step Guided Switch Test panel and service worker caches confirmed-bits.js", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const sw = readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  assert.match(html, /id="switch-test-panel"/);
  assert.match(html, /id="switch-test-count" class="tag">0\/5</);
  assert.match(sw, /"\.\/js\/confirmed-bits\.js"/);
  assert.match(sw, /"\.\/js\/switch-test\.js"/);
});
