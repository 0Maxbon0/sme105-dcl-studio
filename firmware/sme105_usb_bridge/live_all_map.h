#pragma once
#include <stdint.h>

// Mode 41H IW2..IW4 in frames 1..15; mode 21H responds in the same slots.
// Frame length remains 6 (22.5 ms/frame, 360 ms/block at 9600 baud).
// All 29 active manual-Escort channels (10 dead/auto channels removed).
// 16 key diagnostic channels repeat twice per block (~180 ms / 5.6 Hz);
// 13 slower/reference channels report once per block (360 ms / 2.8 Hz).
DRAM_ATTR const uint8_t kAllLivePids[16][3] = {
  {0x00, 0x00, 0x00},
  {0x01, 0x15, 0x1B},
  {0x18, 0x04, 0x24},
  {0x09, 0x0D, 0x10},
  {0x27, 0x11, 0x0F},
  {0x26, 0x2A, 0x06},
  {0x08, 0x0E, 0x05},
  {0x0C, 0x1A, 0x03},
  {0x01, 0x15, 0x28},
  {0x18, 0x04, 0x1B},
  {0x09, 0x0D, 0x24},
  {0x27, 0x11, 0x2B},
  {0x26, 0x2A, 0x2D},
  {0x08, 0x0E, 0x17},
  {0x0C, 0x1A, 0x25},
  {0x07, 0x2E, 0x0B},
};
constexpr uint8_t kAllLiveColumns = 3, kAllLiveMapWords = 45;

inline uint8_t IRAM_ATTR allLivePid(uint8_t frame, uint8_t column) {
  return frame < 16 && column < kAllLiveColumns ? kAllLivePids[frame][column] : 0;
}
