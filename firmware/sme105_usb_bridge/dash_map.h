#pragma once
#include <stdint.h>

// Same 41H/21H envelope as ALL. Frame zero stays reserved for protocol
// control. IW2 and IW3 always carry N and VS. IW4 cycles auxiliary inputs.
DRAM_ATTR const uint8_t kDashAux[4] = {0x27, 0x0E, 0x10, 0x11};
inline uint8_t IRAM_ATTR dashPid(uint8_t frame, uint8_t column) {
  if (frame == 0 || frame > 15 || column > 2) return 0;
  return column == 0 ? 0x01 : column == 1 ? 0x18 : kDashAux[(frame - 1) & 3];
}

// A normal frame contains 10 or 12 bytes through IW4 at ~13.54 ms.
// Combine the short gap before IW2 into the same RXB. Never wait for
// another frame. Unsigned differences tolerate timer rollover.
inline bool dashBatchReady(uint16_t count, uint32_t now, uint32_t oldest, uint32_t newest) {
  return count >= 12 || now - oldest >= 14000u || now - newest >= 4250u;
}

// SMART v1 loads once. Preserve frame zero and avoid mid-session reload gaps.
DRAM_ATTR const uint8_t kSmartMap[16][3] = {
  {0x00, 0x00, 0x00},
  {0x01, 0x09, 0x10},
  {0x18, 0x27, 0x11},
  {0x01, 0x03, 0x04},
  {0x18, 0x05, 0x06},
  {0x01, 0x08, 0x0C},
  {0x18, 0x09, 0x0D},
  {0x01, 0x27, 0x0F},
  {0x28, 0x24, 0x25},
  {0x18, 0x2B, 0x2A},
  {0x01, 0x15, 0x1A},
  {0x18, 0x09, 0x1B},
  {0x01, 0x27, 0x2E},
  {0x18, 0x0B, 0x0E},
  {0x01, 0x2D, 0x07},
  {0x18, 0x17, 0x26},
};
inline uint8_t IRAM_ATTR smartPid(uint8_t frame, uint8_t column) {
  return frame < 16 && column < 3 ? kSmartMap[frame][column] : 0;
}
