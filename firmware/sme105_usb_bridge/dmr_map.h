#pragma once
#include <stdint.h>

// Fixed read-only DMR windows. Offset zero means “skip” in the Ford map.
// Every profile requests four columns in frames 1..15 (60 words total).
constexpr uint8_t kDmrMapColumns = 4;
constexpr uint8_t kDmrMapFrames = 15;
constexpr uint8_t kDmrMapWords = kDmrMapColumns * kDmrMapFrames;

constexpr uint8_t dmrOffset(uint8_t profile, uint8_t frame, uint8_t column) {
  return frame < 1 || frame > kDmrMapFrames || column >= kDmrMapColumns ? 0 :
         profile == 0 ? static_cast<uint8_t>(0x10 + (frame - 1) * kDmrMapColumns + column) :
                        static_cast<uint8_t>(0x01 + (frame - 1) * kDmrMapColumns + column);
}

constexpr uint8_t dmrQualifier(uint8_t profile) {
  return profile == 1 ? 0x08 :
         profile == 2 ? 0x10 :
         profile == 3 ? 0x14 :
         profile == 4 ? 0x18 : 0x00;
}

static_assert(dmrOffset(0, 1, 0) == 0x10 && dmrOffset(0, 15, 3) == 0x4B,
              "DMR_REG covers offsets 10..4B");
static_assert(dmrOffset(1, 1, 0) == 0x01 && dmrOffset(1, 15, 3) == 0x3C &&
              dmrOffset(2, 1, 0) == 0x01 && dmrOffset(2, 15, 3) == 0x3C &&
              dmrOffset(3, 1, 0) == 0x01 && dmrOffset(3, 15, 3) == 0x3C &&
              dmrOffset(4, 1, 0) == 0x01 && dmrOffset(4, 15, 3) == 0x3C,
              "DMR RAM windows cover offsets 01..3C without skip offset zero");
