/** Owner-defined throttle display range and confirmed bit flags. Recorded ECU values stay unchanged. */
import { displayReading } from './pids.js';
import { confirmedBitCard, confirmedBitValue } from './confirmed-bits.js';
export function throttlePercent(raw) {
  return Number.isFinite(raw) ? Math.round(Math.max(0, Math.min(100, 100 * (raw - 179) / (970 - 179)))) : null;
}
export function dashboardReading(name, value, options = {}) {
  if (name === 'THROTTLE_PERCENT') return { value: throttlePercent(value), unit: '%' };
  const flag = confirmedBitCard(name);
  if (flag) return { value: confirmedBitValue(flag, value), unit: '' };
  return displayReading(name, value, options);
}
