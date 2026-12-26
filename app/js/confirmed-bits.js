/** Confirmed SME-105 bit-flag display cards derived from raw BITMAP/FMEM words.
 * Display descriptors only: never inserted into PIDS, ECU requests, or raw archives. */

export const CONFIRMED_BIT_CARDS = Object.freeze([
  Object.freeze({
    name: "FLAG_FUEL_PUMP",
    title: "Fuel pump",
    source: "BITMAP_0",
    bit: 7,
    mask: 0x080,
    onText: "ON",
    offText: "OFF",
    isFault: false,
    groups: Object.freeze(["switches"]),
    reference: "OFF with ignition on / engine off; ON while cranking and running.",
    meaning: "Confirmed on 1998 Escort SME-105 (BITMAP_0 bit 7 · FPM): fuel pump relay command state.",
  }),
  Object.freeze({
    name: "FLAG_CANISTER_PURGE",
    title: "Canister purge",
    source: "BITMAP_0",
    bit: 10,
    mask: 0x400,
    onText: "ACTIVE",
    offText: "OFF",
    isFault: false,
    groups: Object.freeze(["switches", "fuel"]),
    reference: "OFF at idle/cold; ACTIVE when warm, moving, and above idle airflow.",
    meaning: "BITMAP_0 bit 10 (Ford LHBH1 CANP): evaporative canister purge non-zero duty command.",
  }),
  Object.freeze({
    name: "FLAG_PSP",
    title: "Power steering",
    source: "BITMAP_1",
    bit: 1,
    mask: 0x002,
    onText: "ACTIVE",
    offText: "IDLE",
    isFault: false,
    groups: Object.freeze(["switches"]),
    reference: "IDLE straight ahead; ACTIVE under high steering load (raises IAC duty).",
    meaning: "Confirmed on 1998 Escort SME-105 (BITMAP_1 bit 1 · PSP): power-steering pressure switch closed.",
  }),
  Object.freeze({
    name: "FLAG_DECEL_OVERRUN",
    title: "Decel / Overrun",
    source: "BITMAP_1",
    bit: 5,
    mask: 0x020,
    onText: "ACTIVE",
    offText: "OFF",
    isFault: false,
    groups: Object.freeze(["engine", "switches"]),
    reference: "ACTIVE on closed throttle above ~1300 RPM; OFF below ~1250 RPM or on throttle.",
    meaning: "Confirmed across 36,511 vehicle samples (BITMAP_1 bit 5): closed-throttle over-RPM / deceleration mode.",
  }),
  Object.freeze({
    name: "FLAG_MAF_FMEM",
    title: "MAF fallback",
    source: "FMEM_FLAGS",
    bit: 3,
    mask: 0x08,
    onText: "FAULT",
    offText: "OK",
    isFault: true,
    groups: Object.freeze(["switches", "fuel"]),
    reference: "OK during normal operation; FAULT when ECU substitutes MAF failure fallback.",
    meaning: "Confirmed on 1998 Escort SME-105 (FMEM_FLAGS bit 3 · MFMFLG): MAF sensor failure fallback flag.",
  }),
  Object.freeze({
    name: "FLAG_IAT_FMEM",
    title: "IAT fallback",
    source: "FMEM_FLAGS",
    bit: 5,
    mask: 0x20,
    onText: "FAULT",
    offText: "OK",
    isFault: true,
    groups: Object.freeze(["switches", "temp"]),
    reference: "OK during normal operation; FAULT when ECU substitutes IAT/ACT fallback (~17.8°C).",
    meaning: "Confirmed on 1998 Escort SME-105 (FMEM_FLAGS bit 5 · AFMFLG): intake-air temperature failure fallback flag.",
  }),
]);

const BY_NAME = new Map(CONFIRMED_BIT_CARDS.map((card) => [card.name, card]));

export function confirmedBitCard(name) {
  return BY_NAME.get(name) || null;
}

export function confirmedBitValue(cardOrName, raw) {
  const card = typeof cardOrName === "string" ? BY_NAME.get(cardOrName) : cardOrName;
  if (!card || !Number.isFinite(raw)) return null;
  return (Math.trunc(raw) >> card.bit) & 1;
}

export function confirmedBitText(cardOrName, bitValue) {
  const card = typeof cardOrName === "string" ? BY_NAME.get(cardOrName) : cardOrName;
  if (!card || !Number.isFinite(bitValue)) return "—";
  return bitValue >= 0.5 ? card.onText : card.offText;
}
