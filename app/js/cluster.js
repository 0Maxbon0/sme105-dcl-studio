import { displayReading } from "./pids.js";
import { putNumber } from "./number-motion.js";
import {
  SHIFT_MODES,
  SHIFT_MODE_ORDER,
  createSmartShiftStabilizer,
  normalizeShiftMode,
  simulateSmartShiftFrame,
  smartShiftAdvice,
} from "./smart-shift.js";

// Display only. Read the same parity-checked samples as Live, never archival
// rows, smoothed VSBAR, or values carried over a foreground/replay boundary.
const targets = [0, 2000, 2500, 3000, 3500, 4000, 4500];
const bounds = { N: [0, 10000], VS: [0, 160], ECT: [-50, 150], VBAT: [0, 20], LOAD: [0, 160], APT: [-1, 1], DSDRPM: [0, 4000] };
export function instrumentsFor(state, now, target, boundary = -Infinity, shiftMode = "light", stabilizer = null) {
  const { op } = state;
  const simulation = state.transport === "demo" || op?.source === "simulation";
  const blank = reason => ({ reason, simulation, rpm: null, speed: null, shift: false, smartShift: null });
  if (state.review?.active) return blank("Saved session");
  if (state.link === "reconnecting" || state.resuming || state.recovering || op?.session?.replaying) return blank("Reconnecting");
  if (state.link !== "ready") return blank("Disconnected");
  if (op?.kind !== "live") return blank("Start Smart Dash in Live");
  if (state.phase !== "read" || !op.session?.started || op.operatorStop) return blank(state.phase === "stopping" ? "Stopping" : "Waiting for stream");
  const pids = state.cart?.snapshot()?.pids;
  function sample(name, offset = 1) {
    const s = pids?.[name]?.samples?.at(-offset);
    const [min, max] = bounds[name];
    if (!s || s.recovered || !Number.isFinite(s.receivedAt) || s.receivedAt <= boundary ||
        s.receivedAt > now || now - s.receivedAt > (["SMART","DASH"].includes(op.variant) && (name === "N" || name === "VS") ? 250 : 950) || !Number.isFinite(s.value) ||
        s.value < min || s.value > max) return null;
    return s;
  }
  const n = sample("N"), v = sample("VS"), load = sample("LOAD"), apt = sample("APT"), dsdrpm = sample("DSDRPM");
  const rpm = n?.value ?? null;
  const speed = v ? displayReading("VS", v.value).value : null;
  const prev = sample("N", 2), priorSpeed = sample("VS", 2);
  // A user-set reminder, not a gear or torque estimate. Require two
  // observations, motion, synchronized clocks and positive engine load.
  const pair = [n, v, load];
  const aligned = pair.every(s => s && now - s.receivedAt <= 550 && Number.isFinite(s.t)) &&
    Math.max(...pair.map(s => s.t)) - Math.min(...pair.map(s => s.t)) <= 0.55;
  const shift = !!(aligned && targets.includes(target) && target && rpm >= target && speed >= 10 &&
    load.value >= 20 && load.value <= 85 && prev && priorSpeed && prev.t < n.t && priorSpeed.t < v.t &&
    n.t - prev.t <= 0.55 && v.t - priorSpeed.t <= 0.55 && rpm >= prev.value &&
    v.value >= priorSpeed.value && priorSpeed.value > 0 &&
    Math.abs(n.value / v.value - prev.value / priorSpeed.value) < 0.10 * n.value / v.value &&
    (!["ALL","DASH","SMART"].includes(op.variant) || (apt?.value === 0 && now - apt.receivedAt <= 550)));
  const shiftInput = {
    rpm,
    speedKmh: speed,
    load: load?.value ?? null,
    apt: apt?.value ?? null,
    dsdrpm: dsdrpm?.value ?? null,
    mode: shiftMode,
  };
  const smartShift = stabilizer
    ? stabilizer.update({ ...shiftInput, nowMs: now })
    : smartShiftAdvice(shiftInput);
  return { simulation, rpm, speed, shift, smartShift, ect: sample("ECT")?.value, vbat: sample("VBAT")?.value, load: load?.value,
    age: n || v ? now - Math.min(n?.receivedAt ?? now, v?.receivedAt ?? now) : null,
    reason: !n && !v ? "Waiting for samples" : !n ? "RPM unavailable" :
      !v ? (["LIVE2","LIVE3"].includes(op.variant) ? "Use Smart Dash or Engine for speed" : "Speed unavailable") : "" };
}

const byId = id => document.getElementById(id);
const put = (el, value) => { if (el.textContent !== value) el.textContent = value; };
function point(angle, r) {
  const a = angle * Math.PI / 180;
  return [(150 + Math.sin(a)*r).toFixed(2), (150 - Math.cos(a)*r).toFixed(2)];
}
function arc(r, start, end) {
  return 'M' + point(start,r).join(' ') + ' A' + r + ' ' + r + ' 0 ' + (end-start > 180 ? 1 : 0) + ' 1 ' + point(end,r).join(' ');
}
function makeDial(id, maximum, divisions, label, unit) {
  const root = byId(id);
  let ticks = "";
  for (let i=0; i<=divisions*5; i++) {
    const part = i/(divisions*5), angle = part*264 - 132, major = i%5 === 0;
    const [x,y] = point(angle, 91);
    ticks += '<path d="M'+point(angle,118).join(" ")+'L'+point(angle,major?104:112).join(" ")+'" stroke="'+
      (part >= .75 ? "#ff5b4f" : major ? "#f1f5fd" : "#718398")+'" stroke-width="'+(major ? 2.3 : 1.2)+'"/>';
    if (major) ticks += '<text x="'+x+'" y="'+y+'" dy=".34em" fill="'+(part >= .75 ? "#ff8269" : "#e1eaf2")+'">'+
      Math.round(part*(id==="ic-rpm" ? 8 : maximum))+'</text>';
  }
  // Static geometry is built once. Live updates touch only the needle, arc
  // Readouts settle independently. The needle stays locked to the latest sample.
  root.innerHTML = '<svg viewBox="0 0 300 267" aria-hidden="true"><path fill="none" stroke="#233443" stroke-width="7" d="'+arc(128,-132,132)+'"/>'+
    '<path fill="none" stroke="#8e383a" stroke-width="7" d="'+arc(128,66,132)+'"/>'+
    '<path class="ic-fill" fill="none" stroke="currentColor" stroke-width="7" pathLength="100" stroke-dasharray="0 100" d="'+arc(128,-132,132)+'"/>'+
    ticks+'<g class="ic-needle"><path d="M149 28h2l1 18h-4ZM148 71h4l3 47h-10Z" fill="currentColor"/><circle cx="150" cy="150" r="38" fill="#0b1620"/></g>'+
    '<text x="150" y="157" class="ic-number">—</text><text x="150" y="183" class="ic-unit">'+unit+'</text>'+
    '<text x="150" y="242" class="ic-caption">'+label+'</text></svg>';
  const needle = root.querySelector(".ic-needle"), fill = root.querySelector(".ic-fill"), value = root.querySelector(".ic-number");
  let previous;
  return raw => {
    if (previous === raw) return;
    previous = raw;
    const part = raw == null ? 0 : Math.min(1,raw / maximum);
    const number = raw == null ? "—" : String(Math.round(raw));
    putNumber(value, number);
    root.setAttribute("aria-label", label + " " + number + " " + unit);
    needle.style.visibility = raw == null ? "hidden" : "visible";
    needle.setAttribute("transform", "rotate("+(264*part-132)+" 150 150)");
    fill.setAttribute("stroke-dasharray", (part*100)+" 100");
    root.style.color = part >= .75 ? "#ff514d" : part >= .6 ? "#ffad52" : "#41e3ce";
  };
}

export function mountCluster({ getState, stop, onChange, setMode }) {
  const dialog = byId("cluster");
  const tach = makeDial("ic-rpm",8000,8,"RPM × 1000","RPM");
  const speedo = makeDial("ic-speed",220,11,"VEHICLE SPEED","km/h");
  const lamps = byId("ic-lamps");
  lamps.innerHTML = "<i></i>".repeat(12);
  const lights = [...lamps.children];
  const buttons = { preview: byId("ic-preview"), stop: byId("ic-stop"), target: byId("ic-target"), mode: byId("ic-mode") };
  let target = 0, shiftMode = "light", mode = "portrait", preview = false, timer, boundary = -Infinity;
  const stabilizer = createSmartShiftStabilizer();
  const key = "escort-rpm-reminder";
  const modeKey = "escort-shift-mode";
  const sweep = byId("ic-sweep");
  let sweepFrame = 0, elapsed = 0, started = 0, watchingDash = false;
  function pauseSweep(reset = false) {
    if (sweepFrame) {
      cancelAnimationFrame(sweepFrame);
      elapsed += performance.now() - started;
      sweepFrame = 0;
    }
    if (reset) elapsed = 0;
    put(sweep, "Play gauges");
  }
  function previewData() {
    const ms = elapsed + (sweepFrame ? performance.now() - started : 0);
    // Synthetic loop isolated from the controller, sessions and exports.
    const sim = simulateSmartShiftFrame(ms, shiftMode);
    const smartShift = smartShiftAdvice({
      rpm: sim.rpm,
      speedKmh: sim.speed,
      load: sim.load,
      apt: sim.apt,
      mode: shiftMode,
    });
    const manualShift = target > 0 && sim.rpm >= target && sim.apt === 0;
    return { rpm: sim.rpm, speed: sim.speed, ect: sim.ect, vbat: sim.vbat, load: sim.load,
      simulation: true, shift: manualShift, smartShift };
  }
  sweep.addEventListener("click", () => {
    if (!preview || !dialog.open) return;
    if (sweepFrame) { pauseSweep(); paint(); return; }
    started = performance.now();
    put(sweep, "Pause");
    const tick = () => {
      if (!preview || !dialog.open || document.hidden) { pauseSweep(); return; }
      sweepFrame = requestAnimationFrame(tick);
      paint();
    };
    sweepFrame = requestAnimationFrame(tick);
  });
  try {
    const stored = localStorage.getItem(key);
    if (stored !== null && targets.includes(Number(stored))) target = Number(stored);
    const storedMode = localStorage.getItem(modeKey);
    if (storedMode !== null) shiftMode = normalizeShiftMode(storedMode);
  } catch { /* optional preference */ }
  const orient = next => {
    mode = next;
    void setMode(next).catch(() => { byId("ic-turn").title = "Rotate device manually"; });
  };
  function exit() {
    if (!dialog.open) return;
    clearInterval(timer);
    preview = false;
    pauseSweep(true);
    stabilizer.reset();
    watchingDash = false;
    dialog.close();
    document.body.classList.remove("ic-open");
    orient("off");
    onChange();
  }
  let previousLit = -1;
  function paint() {
    if (!dialog.open) return;
    const state = getState();
    if ((watchingDash && !state.op) || state.review?.active || (state.op && state.op.kind !== "live") ||
        !byId("ignition-confirmation").hidden || !byId("modal").hidden) { exit(); return; }
    const busy = !!state.op || !!state.combined?.active;
    if (busy || state.link === "reconnecting") preview = false;
    if (!preview && (sweepFrame || elapsed)) pauseSweep(true);
    if (sweep.hidden === preview) sweep.hidden = !preview;
    if (byId("ic-brand").hidden !== preview) byId("ic-brand").hidden = preview;
    const now = Date.now();
    if (state.link !== "ready" || state.resuming || state.recovering || state.op?.session?.replaying) {
      boundary = now;
      stabilizer.reset();
    }
    const data = preview ? previewData() : instrumentsFor(state, now, target, boundary, shiftMode, stabilizer);
    const ss = data.smartShift;
    tach(data.rpm);
    speedo(data.speed);
    const show = (id, value, suffix, digits=0) => putNumber(byId(id), value == null ? "—" : value.toFixed(digits) + suffix);
    show("ic-ect",data.ect,"°C");
    show("ic-vbat",data.vbat," V",1);
    show("ic-load",data.load,"%",0);
    const source = data.simulation ? "SIMULATION" : data.reason || (state.op?.variant === "SMART" ? "SMART DASH · " : state.op?.variant === "DASH" ? "DASH · " : "LIVE · ") + String(state.transport).toUpperCase();
    put(byId("ic-source"),source);
    put(byId("ic-age"),preview ? "PREVIEW · " + SHIFT_MODES[shiftMode].name.toUpperCase() : data.age == null ? "SME-105" : Math.floor(data.age / 50)*50 + " ms age");
    const status = data.simulation ? "demo" : data.reason ? "wait" : "live";
    if (dialog.dataset.signal !== status) dialog.dataset.signal = status;
    if (dialog.dataset.shiftMode !== shiftMode) dialog.dataset.shiftMode = shiftMode;
    const lampRatio = target ? (data.rpm == null ? 0 : Math.min(1, data.rpm / target)) : (ss?.lampRatio ?? 0);
    const lit = data.rpm == null ? 0 : Math.min(12, Math.floor(12 * lampRatio));
    if (lit !== previousLit) {
      lights.forEach((lamp,i) => lamp.classList.toggle("on",i < lit));
      previousLit = lit;
    }
    const gearEl = byId("ic-gear");
    if (gearEl) {
      const gLabel = ss ? (ss.gear >= 1 ? "G" + ss.gear : ss.gearLabel) : "—";
      put(gearEl, gLabel);
      const gState = !target && ss?.action === "up" ? "up" : !target && ss?.action === "down" ? "down" : (ss?.gear >= 1 ? "in" : "N");
      if (gearEl.dataset.gear !== gState) gearEl.dataset.gear = gState;
      gearEl.setAttribute("aria-label", ss?.gear >= 1 ? "Gear " + ss.gear : ss?.clutch ? "Clutch or neutral" : "Neutral");
    }
    const reminder = byId("ic-shift");
    if (target) {
      reminder.classList.toggle("lit", data.shift);
      reminder.classList.remove("down", "hold");
      put(reminder, data.shift ? "↑ SHIFT · RPM" : "RPM ALERT");
    } else {
      const isUp = ss?.action === "up";
      const isDown = ss?.action === "down";
      const isHold = ss?.action === "hold" || ss?.action === "idle" || ss?.action === "clutch";
      reminder.classList.toggle("lit", isUp);
      reminder.classList.toggle("down", isDown);
      reminder.classList.toggle("hold", isHold);
      put(reminder, ss ? ss.badge : SHIFT_MODES[shiftMode].label);
      if (ss?.detail) reminder.title = ss.detail;
    }
    if (buttons.mode) put(buttons.mode, SHIFT_MODES[shiftMode].label);
    put(buttons.target, target ? "Alert " + target : "Smart");
    put(byId("ic-info"), preview ? "Demo only" : "Passenger only");
    if (buttons.stop.hidden === busy) buttons.stop.hidden = !busy;
    const stopping = state.phase === "stopping";
    if (buttons.stop.disabled !== stopping) buttons.stop.disabled = stopping;
    const hidePreview = busy || state.link === "reconnecting";
    if (buttons.preview.hidden !== hidePreview) buttons.preview.hidden = hidePreview;
    put(buttons.preview, preview ? "End preview" : "Preview");
  }
  function open() {
    if (dialog.open) return;
    watchingDash = ["SMART","DASH"].includes(getState().op?.variant);
    dialog.showModal();
    document.body.classList.add("ic-open");
    orient("portrait");
    timer = setInterval(paint, 100); // expire frozen readings even when no packets arrive
    paint();
    onChange();
  }
  byId("cluster-open").addEventListener("click", open);
  byId("ic-turn").addEventListener("click", () => orient(mode === "portrait" ? "landscape" : "portrait"));
  byId("ic-back").addEventListener("click", exit);
  dialog.addEventListener("cancel", e => { e.preventDefault(); exit(); });
  window.addEventListener("escort-instruments-back", exit);
  document.addEventListener("visibilitychange", () => {
    boundary = Date.now();
    stabilizer.reset();
    if (document.hidden) pauseSweep(); else paint();
  });
  buttons.preview.addEventListener("click", () => { preview = !preview; stabilizer.reset(); paint(); });
  if (buttons.mode) {
    buttons.mode.addEventListener("click", () => {
      shiftMode = SHIFT_MODE_ORDER[(SHIFT_MODE_ORDER.indexOf(shiftMode) + 1) % SHIFT_MODE_ORDER.length];
      try { localStorage.setItem(modeKey, shiftMode); } catch { /* optional */ }
      paint();
    });
  }
  buttons.target.addEventListener("click", () => {
    target = targets[(targets.indexOf(target)+1)%targets.length];
    try { localStorage.setItem(key, String(target)); } catch { /* optional */ }
    paint();
  });
  buttons.stop.addEventListener("click", () => { stop(); exit(); });
  return { open, active: () => dialog.open, paint };
}
