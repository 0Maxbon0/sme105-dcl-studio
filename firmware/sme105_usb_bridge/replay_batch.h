#pragma once
#include "telemetry_ring.h"
#include <cstdio>

// Task context only. Keep the existing RXB format and never advance the
// consumer until the entire line has been queued. Stop before sequence wrap.
inline size_t formatReplayBatch(const TelemetryRing& ring, uint32_t start,
                                unsigned budget, char* line, size_t capacity,
                                unsigned& used) {
  used = 0;
  TelemetryRing::Record r;
  if (!start || !budget || !ring.get(start, r)) return 0;
  const uint32_t base = r.at;
  uint32_t offsets[16];
  size_t length = 0;
  auto append = [&](const char* fmt, unsigned long value) {
    const int n = snprintf(line + length, capacity - length, fmt, value);
    if (n <= 0 || static_cast<size_t>(n) >= capacity - length) return false;
    length += n;
    return true;
  };
  if (!append("RXB t_us=%lu", base) || !append(" seq_start=%lu data=", start)) return 0;
  unsigned count = 0;
  for (; count < 16 && count < budget && start + count != 0; ++count) {
    if (!ring.get(start + count, r)) break;
    offsets[count] = r.at - base;
    if (!append("%02lX", static_cast<unsigned>(r.value))) return 0;
  }
  for (unsigned i = 0; i < count; ++i) {
    if (!append(i ? ",%lu" : " dt=%lu", static_cast<unsigned long>(offsets[i]))) return 0;
  }
  if (length + 1 >= capacity) return 0;
  line[length++] = '\n';
  line[length] = 0;
  used = count;
  return length;
}
