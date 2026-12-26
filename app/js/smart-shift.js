/**
 * Smart Shift gear estimator & driving-mode shift advisor for the
 * 1998 European Ford Escort Mk6 1.6 16v Zetec-E with iB5 5-speed manual.
 *
 * Mechanical RPM/(km/h) ratios cross-check factory iB5 ratios
 * (3.58 / 1.93 / 1.28 / 0.95 / 0.76, final drive 3.82:1, ~1.777 m tire)
 * against 447,163 logged (N, VS) samples from this car:
 *   G1: 128.3 rpm/(km/h)  (empirical peak 129.3, n=70,049)
 *   G2:  69.1 rpm/(km/h)  (empirical peak  69.1, n=149,605)
 *   G3:  45.9 rpm/(km/h)  (empirical peak  45.9, n=135,837)
 *   G4:  34.0 rpm/(km/h)  (empirical peak  34.0, n=21,988)
 *   G5:  27.2 rpm/(km/h)  (35.83 × 0.76 = 27.23)
 *
 * The ECU does not report gear number; gear is inferred from synchronized
 * RPM and vehicle speed and stays fail-closed when the clutch is in,
 * signals are stale/invalid, or ratios fall outside tolerance.
 */

export const ESCORT_16_IB5 = Object.freeze({
  gears: Object.freeze([1, 2, 3, 4, 5]),
  ratios: Object.freeze({ 1: 128.3, 2: 69.1, 3: 45.9, 4: 34.0, 5: 27.2 }),
  ratioTolerance: 0.095,
  peakTorqueRpm: 3000,
  peakPowerRpm: 5500,
  redlineRpm: 6100,
  maxDownshiftLandingRpm: 5300,
  minMovingKmh: 5,
  minRunningRpm: 600,
});

export const SHIFT_MODE_ORDER = Object.freeze(["eco", "light", "turbo"]);

export const SHIFT_MODES = Object.freeze({
  eco: Object.freeze({
    id: "eco",
    label: "ECO",
    name: "Fuel Saver",
    upRpm: Object.freeze({ 1: 2400, 2: 2250, 3: 2150, 4: 2100 }),
    downRpm: Object.freeze({ 2: 1150, 3: 1350, 4: 1450, 5: 1500 }),
    loadBoostThreshold: 65,
    loadBoostPerPct: 14,
    loadBoostMax: 350,
  }),
  light: Object.freeze({
    id: "light",
    label: "LIGHT",
    name: "Light",
    upRpm: Object.freeze({ 1: 3000, 2: 3000, 3: 2950, 4: 2900 }),
    downRpm: Object.freeze({ 2: 1250, 3: 1550, 4: 1700, 5: 1850 }),
    loadBoostThreshold: 70,
    loadBoostPerPct: 12,
    loadBoostMax: 300,
  }),
  turbo: Object.freeze({
    id: "turbo",
    label: "TURBO",
    name: "Best Speed",
    upRpm: Object.freeze({ 1: 5700, 2: 5650, 3: 5600, 4: 5550 }),
    downRpm: Object.freeze({ 2: 2000, 3: 2600, 4: 2900, 5: 3100 }),
    loadBoostThreshold: Infinity,
    loadBoostPerPct: 0,
    loadBoostMax: 0,
  }),
});

export function normalizeShiftMode(modeId) {
  return SHIFT_MODE_ORDER.includes(modeId) ? modeId : "light";
}

export function shiftSpeedForGear(gear, modeId = "light") {
  const mode = SHIFT_MODES[normalizeShiftMode(modeId)];
  const ratio = ESCORT_16_IB5.ratios[gear];
  if (!ratio) return { upRpm: null, upKmh: null, downRpm: null, downKmh: null };
  const upRpm = mode.upRpm[gear] ?? null;
  const downRpm = mode.downRpm[gear] ?? null;
  return {
    upRpm,
    upKmh: upRpm == null ? null : Math.round(upRpm / ratio),
    downRpm,
    downKmh: downRpm == null ? null : Math.round(downRpm / ratio),
  };
}

export function estimateGear(rpm, speedKmh) {
  if (!Number.isFinite(rpm) || !Number.isFinite(speedKmh) || rpm < 0 || speedKmh < 0) {
    return { gear: null, label: "—", ratio: null, error: null, inSync: false, clutch: false };
  }
  if (speedKmh < ESCORT_16_IB5.minMovingKmh) {
    return { gear: 0, label: "N", ratio: null, error: null, inSync: false, clutch: false };
  }
  if (rpm < ESCORT_16_IB5.minRunningRpm) {
    return { gear: null, label: "N", ratio: null, error: null, inSync: false, clutch: true };
  }
  const ratio = rpm / speedKmh;
  let bestGear = 1;
  let bestError = Infinity;
  for (const gear of ESCORT_16_IB5.gears) {
    const nominal = ESCORT_16_IB5.ratios[gear];
    const relError = Math.abs(ratio - nominal) / nominal;
    if (relError < bestError) {
      bestError = relError;
      bestGear = gear;
    }
  }
  if (bestError <= ESCORT_16_IB5.ratioTolerance) {
    return { gear: bestGear, label: String(bestGear), ratio, error: bestError, inSync: true, clutch: false };
  }
  return { gear: null, label: "N", ratio, error: bestError, inSync: false, clutch: true };
}

export function isNearIdleTarget({ rpm, dsdrpm, apt = null, load = null } = {}) {
  if (!Number.isFinite(rpm) || !Number.isFinite(dsdrpm) || dsdrpm < 500) return false;
  if (rpm < dsdrpm - 140 || rpm > dsdrpm + 250) return false;
  if (apt !== -1 && apt != null) return false;
  if (load != null && Number.isFinite(load) && load > 22) return false;
  return true;
}

export function recommendedGearForSpeed(speedKmh, modeId = "light", prevGear = null, speedHystKmh = 2.5) {
  if (!Number.isFinite(speedKmh) || speedKmh < ESCORT_16_IB5.minMovingKmh) return 1;
  const modeKey = normalizeShiftMode(modeId);
  const upSpeeds = [1, 2, 3, 4].map(gear => shiftSpeedForGear(gear, modeKey).upKmh);
  let ideal = 5;
  for (let i = 0; i < 4; i++) {
    if (speedKmh < upSpeeds[i]) { ideal = i + 1; break; }
  }
  if (prevGear >= 1 && prevGear <= 5 && ideal !== prevGear && speedHystKmh > 0) {
    if (ideal > prevGear && prevGear <= 4 && speedKmh < upSpeeds[prevGear - 1] + speedHystKmh) {
      return prevGear;
    }
    if (ideal < prevGear && prevGear >= 2 && speedKmh > upSpeeds[prevGear - 2] - speedHystKmh) {
      return prevGear;
    }
  }
  return ideal;
}

function loadBoostRpm(mode, load) {
  if (!Number.isFinite(load) || mode.loadBoostMax <= 0 || load <= mode.loadBoostThreshold) return 0;
  return Math.min(mode.loadBoostMax, Math.round((load - mode.loadBoostThreshold) * mode.loadBoostPerPct));
}

function buildAdviceForGear({
  gear,
  rpm,
  speedKmh,
  load,
  apt,
  dsdrpm,
  modeKey,
  profile,
  currentAction = null,
  currentBestGear = null,
  rpmHyst = 180,
  speedHystKmh = 2.5,
}) {
  const idealGear = recommendedGearForSpeed(speedKmh, modeKey, currentBestGear, speedHystKmh);

  if (gear === 0) {
    const startUp = shiftSpeedForGear(1, modeKey);
    return {
      mode: modeKey,
      modeLabel: profile.label,
      gear: 0,
      gearLabel: "N",
      inSync: false,
      clutch: false,
      bestGear: 1,
      action: "idle",
      targetGear: 1,
      nextUpRpm: startUp.upRpm,
      nextUpKmh: startUp.upKmh,
      nextDownRpm: null,
      nextDownKmh: null,
      lampRatio: Math.min(1, Math.max(0, rpm / startUp.upRpm)),
      badge: "START G1",
      detail: `1→2 at ${startUp.upKmh} km/h (${startUp.upRpm} rpm)`,
    };
  }

  if (gear == null || !(gear >= 1 && gear <= 5)) {
    const refSched = shiftSpeedForGear(idealGear, modeKey);
    return {
      mode: modeKey,
      modeLabel: profile.label,
      gear: null,
      gearLabel: "N",
      inSync: false,
      clutch: true,
      bestGear: idealGear,
      action: "clutch",
      targetGear: idealGear,
      nextUpRpm: refSched.upRpm,
      nextUpKmh: refSched.upKmh,
      nextDownRpm: refSched.downRpm,
      nextDownKmh: refSched.downKmh,
      lampRatio: Math.min(1, Math.max(0, rpm / (refSched.upRpm || ESCORT_16_IB5.redlineRpm))),
      badge: `BEST G${idealGear}`,
      detail: isNearIdleTarget({ rpm, dsdrpm, apt, load })
        ? `Neutral / idle target — engage G${idealGear} for ${Math.round(speedKmh)} km/h`
        : `Engage G${idealGear} for ${Math.round(speedKmh)} km/h`,
    };
  }

  const ratio = ESCORT_16_IB5.ratios[gear];
  const baseSched = shiftSpeedForGear(gear, modeKey);
  const boost = baseSched.upRpm == null ? 0 : loadBoostRpm(profile, load);
  const effectiveUpRpm = baseSched.upRpm == null
    ? null
    : Math.min(ESCORT_16_IB5.redlineRpm - 100, baseSched.upRpm + boost);
  const effectiveUpKmh = effectiveUpRpm == null ? null : Math.round(effectiveUpRpm / ratio);
  const lampRatio = Math.min(1, Math.max(0, rpm / (effectiveUpRpm || ESCORT_16_IB5.redlineRpm)));

  const throttleClosed = apt === -1;
  const allowLightLoadUp = load == null || load >= 12 || rpm >= 5800;
  const upThreshold = effectiveUpRpm == null ? null : (currentAction === "up" ? effectiveUpRpm - rpmHyst : effectiveUpRpm);
  if (gear < 5 && upThreshold != null && rpm >= upThreshold && !throttleClosed && allowLightLoadUp) {
    const nextGear = gear + 1;
    return {
      mode: modeKey,
      modeLabel: profile.label,
      gear,
      gearLabel: String(gear),
      inSync: true,
      clutch: false,
      bestGear: nextGear,
      action: "up",
      targetGear: nextGear,
      nextUpRpm: effectiveUpRpm,
      nextUpKmh: effectiveUpKmh,
      nextDownRpm: baseSched.downRpm,
      nextDownKmh: baseSched.downKmh,
      lampRatio,
      badge: `↑ SHIFT G${nextGear}`,
      detail: `${gear}→${nextGear} @ ${effectiveUpKmh} km/h (${effectiveUpRpm} rpm)`,
    };
  }

  const downThreshold = baseSched.downRpm == null ? null : (currentAction === "down" ? baseSched.downRpm + rpmHyst : baseSched.downRpm);
  if (gear > 1 && downThreshold != null && rpm <= downThreshold) {
    const prevGear = gear - 1;
    const landingRpm = speedKmh * ESCORT_16_IB5.ratios[prevGear];
    if (landingRpm <= ESCORT_16_IB5.maxDownshiftLandingRpm) {
      return {
        mode: modeKey,
        modeLabel: profile.label,
        gear,
        gearLabel: String(gear),
        inSync: true,
        clutch: false,
        bestGear: prevGear,
        action: "down",
        targetGear: prevGear,
        nextUpRpm: effectiveUpRpm,
        nextUpKmh: effectiveUpKmh,
        nextDownRpm: baseSched.downRpm,
        nextDownKmh: baseSched.downKmh,
        lampRatio,
        badge: `↓ DOWN G${prevGear}`,
        detail: `${gear}→${prevGear} below ${baseSched.downKmh} km/h (${baseSched.downRpm} rpm)`,
      };
    }
  }

  return {
    mode: modeKey,
    modeLabel: profile.label,
    gear,
    gearLabel: String(gear),
    inSync: true,
    clutch: false,
    bestGear: gear,
    action: "hold",
    targetGear: gear,
    nextUpRpm: effectiveUpRpm,
    nextUpKmh: effectiveUpKmh,
    nextDownRpm: baseSched.downRpm,
    nextDownKmh: baseSched.downKmh,
    lampRatio,
    badge: gear < 5 ? `↑G${gear + 1} @ ${effectiveUpKmh}` : "TOP GEAR",
    detail: gear < 5 ? `Next ${gear}→${gear + 1} at ${effectiveUpKmh} km/h (${effectiveUpRpm} rpm)` : "Top gear engaged",
  };
}

export function smartShiftAdvice({
  rpm,
  speedKmh,
  load = null,
  apt = null,
  dsdrpm = null,
  mode = "light",
  currentGear = null,
  currentAction = null,
  currentBestGear = null,
} = {}) {
  const modeKey = normalizeShiftMode(mode);
  const profile = SHIFT_MODES[modeKey];
  const hasRpm = Number.isFinite(rpm);
  const hasSpeed = Number.isFinite(speedKmh);

  if (!hasRpm && !hasSpeed) {
    return {
      mode: modeKey,
      modeLabel: profile.label,
      gear: null,
      gearLabel: "—",
      inSync: false,
      clutch: false,
      bestGear: null,
      action: "none",
      targetGear: null,
      nextUpRpm: null,
      nextUpKmh: null,
      nextDownRpm: null,
      nextDownKmh: null,
      lampRatio: 0,
      badge: profile.label,
      detail: "Waiting for RPM and speed",
    };
  }

  const est = estimateGear(hasRpm ? rpm : NaN, hasSpeed ? speedKmh : NaN);
  const idealGear = hasSpeed ? recommendedGearForSpeed(speedKmh, modeKey, currentBestGear) : null;

  if (!hasRpm || !hasSpeed) {
    return {
      mode: modeKey,
      modeLabel: profile.label,
      gear: null,
      gearLabel: "—",
      inSync: false,
      clutch: false,
      bestGear: idealGear,
      action: "none",
      targetGear: null,
      nextUpRpm: null,
      nextUpKmh: null,
      nextDownRpm: null,
      nextDownKmh: null,
      lampRatio: hasRpm ? Math.min(1, Math.max(0, rpm / ESCORT_16_IB5.redlineRpm)) : 0,
      badge: profile.label,
      detail: hasRpm ? "Speed unavailable" : "RPM unavailable",
    };
  }

  const inEngagedGear = currentGear >= 1 && currentGear <= 5;
  if (speedKmh < ESCORT_16_IB5.minMovingKmh) {
    return buildAdviceForGear({ gear: 0, rpm, speedKmh, load, apt, dsdrpm, modeKey, profile, currentAction, currentBestGear });
  }
  if (!inEngagedGear && isNearIdleTarget({ rpm, dsdrpm, apt, load })) {
    return buildAdviceForGear({ gear: null, rpm, speedKmh, load, apt, dsdrpm, modeKey, profile, currentAction, currentBestGear });
  }
  if (est.clutch || !est.inSync) {
    return buildAdviceForGear({ gear: null, rpm, speedKmh, load, apt, dsdrpm, modeKey, profile, currentAction, currentBestGear });
  }
  return buildAdviceForGear({ gear: est.gear, rpm, speedKmh, load, apt, dsdrpm, modeKey, profile, currentAction, currentBestGear });
}

function classifyRawGear({ rpm, speedKmh, dsdrpm, apt, load, currentGear, cfg }) {
  const stopLimit = currentGear >= 1 && currentGear <= 5 ? cfg.stopEnterKmh : cfg.stopExitKmh;
  if (speedKmh < stopLimit) return 0;
  if (rpm < ESCORT_16_IB5.minRunningRpm) return null;
  const nearIdle = isNearIdleTarget({ rpm, dsdrpm, apt, load });
  const ratio = rpm / speedKmh;
  let bestGear = 1;
  let bestError = Infinity;
  for (const gear of ESCORT_16_IB5.gears) {
    const nominal = ESCORT_16_IB5.ratios[gear];
    const relError = Math.abs(ratio - nominal) / nominal;
    if (relError < bestError) {
      bestError = relError;
      bestGear = gear;
    }
  }
  if (currentGear >= 1 && currentGear <= 5) {
    const curErr = Math.abs(ratio - ESCORT_16_IB5.ratios[currentGear]) / ESCORT_16_IB5.ratios[currentGear];
    if (curErr <= cfg.stayTol) return currentGear;
    if (bestError <= cfg.enterTol && !nearIdle) return bestGear;
    return null;
  }
  if (nearIdle) return null;
  return bestError <= cfg.enterTol ? bestGear : null;
}

export function createSmartShiftStabilizer(options = {}) {
  const cfg = {
    emaAlpha: 0.45,
    enterTol: 0.085,
    stayTol: 0.125,
    stopEnterKmh: 4.0,
    stopExitKmh: 5.5,
    gearEnterDwellMs: 500,
    neutralDwellMs: 350,
    stopDwellMs: 250,
    adviceDwellMs: 550,
    adviceMinHoldMs: 700,
    rpmHyst: 180,
    speedHystKmh: 2.5,
    maxGapMs: 1500,
    ...options,
  };

  let emaRpm = null;
  let emaSpeed = null;
  let lastNowMs = null;
  let lastMode = null;
  let confirmedGear = undefined;
  let candGear = undefined;
  let candGearSince = 0;
  let confirmedAdvice = null;
  let lastAdviceAt = 0;
  let candAdviceKey = "";
  let candAdviceSince = 0;

  function reset() {
    emaRpm = null;
    emaSpeed = null;
    lastNowMs = null;
    lastMode = null;
    confirmedGear = undefined;
    candGear = undefined;
    candGearSince = 0;
    confirmedAdvice = null;
    lastAdviceAt = 0;
    candAdviceKey = "";
    candAdviceSince = 0;
  }

  function update({ rpm, speedKmh, load = null, apt = null, dsdrpm = null, mode = "light", nowMs = Date.now() } = {}) {
    const modeKey = normalizeShiftMode(mode);
    const profile = SHIFT_MODES[modeKey];
    const hasRpm = Number.isFinite(rpm);
    const hasSpeed = Number.isFinite(speedKmh);

    if (!hasRpm || !hasSpeed || rpm < 0 || speedKmh < 0) {
      reset();
      return smartShiftAdvice({ rpm, speedKmh, load, apt, dsdrpm, mode: modeKey });
    }

    if (lastNowMs != null && (nowMs < lastNowMs || nowMs - lastNowMs > cfg.maxGapMs)) {
      reset();
    }
    lastNowMs = nowMs;

    const modeChanged = lastMode != null && lastMode !== modeKey;
    lastMode = modeKey;

    if (emaRpm == null || emaSpeed == null) {
      emaRpm = rpm;
      emaSpeed = speedKmh;
    } else {
      emaRpm = cfg.emaAlpha * rpm + (1 - cfg.emaAlpha) * emaRpm;
      emaSpeed = cfg.emaAlpha * speedKmh + (1 - cfg.emaAlpha) * emaSpeed;
    }

    const rawGear = classifyRawGear({
      rpm: emaRpm,
      speedKmh: emaSpeed,
      dsdrpm,
      apt,
      load,
      currentGear: confirmedGear,
      cfg,
    });

    let gearChanged = false;
    if (confirmedGear === undefined) {
      confirmedGear = rawGear;
      candGear = rawGear;
      candGearSince = nowMs;
      gearChanged = true;
    } else if (rawGear !== candGear) {
      candGear = rawGear;
      candGearSince = nowMs;
    } else if (candGear !== confirmedGear) {
      const dwell = rawGear === 0 ? cfg.stopDwellMs : rawGear == null ? cfg.neutralDwellMs : cfg.gearEnterDwellMs;
      if (nowMs - candGearSince >= dwell) {
        confirmedGear = candGear;
        gearChanged = true;
      }
    }

    const candAdvice = buildAdviceForGear({
      gear: confirmedGear,
      rpm: emaRpm,
      speedKmh: emaSpeed,
      load,
      apt,
      dsdrpm,
      modeKey,
      profile,
      currentAction: modeChanged || gearChanged ? null : (confirmedAdvice?.action ?? null),
      currentBestGear: modeChanged || gearChanged ? null : (confirmedAdvice?.bestGear ?? null),
      rpmHyst: cfg.rpmHyst,
      speedHystKmh: cfg.speedHystKmh,
    });
    const candKey = `${candAdvice.action}:${candAdvice.targetGear ?? ""}:${candAdvice.bestGear ?? ""}`;

    if (!confirmedAdvice || modeChanged || gearChanged) {
      confirmedAdvice = candAdvice;
      lastAdviceAt = nowMs;
      candAdviceKey = candKey;
      candAdviceSince = nowMs;
      return confirmedAdvice;
    }

    const confirmedKey = `${confirmedAdvice.action}:${confirmedAdvice.targetGear ?? ""}:${confirmedAdvice.bestGear ?? ""}`;
    if (candKey === confirmedKey) {
      candAdviceKey = candKey;
      candAdviceSince = nowMs;
      confirmedAdvice = {
        ...candAdvice,
        badge: candAdvice.badge,
        detail: candAdvice.detail,
      };
      return confirmedAdvice;
    }

    if (candKey !== candAdviceKey) {
      candAdviceKey = candKey;
      candAdviceSince = nowMs;
    } else if (nowMs - candAdviceSince >= cfg.adviceDwellMs && nowMs - lastAdviceAt >= cfg.adviceMinHoldMs) {
      confirmedAdvice = candAdvice;
      lastAdviceAt = nowMs;
      return confirmedAdvice;
    }

    return {
      ...confirmedAdvice,
      gear: candAdvice.gear,
      gearLabel: candAdvice.gearLabel,
      inSync: candAdvice.inSync,
      clutch: candAdvice.clutch,
      lampRatio: candAdvice.lampRatio,
      nextUpRpm: candAdvice.nextUpRpm,
      nextUpKmh: candAdvice.nextUpKmh,
      nextDownRpm: candAdvice.nextDownRpm,
      nextDownKmh: candAdvice.nextDownKmh,
    };
  }

  return { update, reset };
}

/**
 * Deterministic 18-second physics-synced preview loop through G1 -> G5 -> G2
 * using the exact Escort 1.6 iB5 ratios and active mode shift speeds.
 */
export function simulateSmartShiftFrame(elapsedMs, modeId = "light") {
  const modeKey = normalizeShiftMode(modeId);
  if (!elapsedMs) {
    // Mechanically synced 3rd gear: 78 * 45.9 = 3580 rpm.
    return { rpm: 3580, speed: 78, ect: 91, vbat: 13.9, load: 42, apt: 0, gear: 3 };
  }
  const profile = SHIFT_MODES[modeKey];
  const cycleSec = 18;
  const t = ((elapsedMs / 1000) % cycleSec + cycleSec) % cycleSec;
  const maxSpeed = modeKey === "turbo" ? 172 : modeKey === "light" ? 105 : 80;
  const shiftPoints = [1, 2, 3, 4].map(g => shiftSpeedForGear(g, modeKey).upKmh);
  const startSpeed = 8;

  if (t <= 12.5) {
    // Accelerating phase: progress 0 -> 1 smoothly with slight ease.
    const u = t / 12.5;
    const speed = startSpeed + (maxSpeed - startSpeed) * Math.pow(u, 0.92);
    // Shift slightly AFTER passing the mode's upshift speed so "↑ SHIFT Gx" visibly lights up.
    let gear = 1;
    for (let i = 0; i < 4; i++) {
      const triggerSpeed = shiftPoints[i] * 1.045;
      if (speed >= triggerSpeed) gear = i + 2;
    }
    const rpm = Math.min(ESCORT_16_IB5.redlineRpm, Math.max(850, speed * ESCORT_16_IB5.ratios[gear]));
    const load = modeKey === "turbo" ? 68 : modeKey === "light" ? 44 : 28;
    return { rpm, speed, ect: 89 + u * 5, vbat: 13.8 + u * 0.3, load, apt: 0, gear };
  }

  // Decelerating phase: 12.5 -> 18s downshifting back toward G1.
  const d = (t - 12.5) / 5.5;
  const speed = maxSpeed - (maxSpeed - startSpeed) * d;
  let gear = 5;
  for (let g = 5; g >= 2; g--) {
    const downSpeed = shiftSpeedForGear(g, modeKey).downKmh;
    if (speed < downSpeed * 0.94) gear = g - 1;
  }
  const rpm = Math.min(ESCORT_16_IB5.redlineRpm, Math.max(900, speed * ESCORT_16_IB5.ratios[gear]));
  return { rpm, speed, ect: 93 - d * 2, vbat: 13.9, load: 16, apt: -1, gear };
}
