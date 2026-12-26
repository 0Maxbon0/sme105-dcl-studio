// Replace the number immediately. A tiny directional settle lets the eye
// follow the change without interpolating sensor data or queueing transitions.
const times = new WeakMap();
export function putNumber(node, value) {
  const next = String(value), before = node.textContent;
  if (next === before) return;
  node.textContent = next;
  const last = times.get(node);
  const prev = parseFloat(before), number = parseFloat(next);
  if (!Number.isFinite(prev) || !Number.isFinite(number) || number === prev ||
      !node.animate || document.hidden || document.body.classList.contains("reduce-motion") ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
    last?.effect?.cancel();
    times.delete(node);
    return;
  }
  const now = performance.now();
  // During fast bursts the digits stay still and legible. Never restart a
  // running animation or delay the freshest text for the previous value.
  const quiet = !last || now - last.change > 125;
  const entry = last || {};
  entry.change = now;
  times.set(node, entry);
  if (!quiet) return;
  const offset = number > prev ? "0.085em" : "-0.085em";
  entry.effect = node.animate([
    {transform:"translateY(" + offset + ")",opacity:.83},
    {transform:"translateY(0)",opacity:1}
  ], {duration:105,easing:"cubic-bezier(.16,.78,.3,1)"});
}
