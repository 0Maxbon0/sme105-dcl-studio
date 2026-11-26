#pragma once
#include <stdint.h>

// Fixed read-only PID discovery scan profiles:
// - Scans 1..4 request 4 columns in frames 1..15 (60 PIDs each).
// - Scan 5 requests 0xF1..0xFF (15 PIDs) in frames 1..4; 0x00 slots are skipped.
// - Scan NEW (profile 5) requests the 52 newly discovered non-zero SME-105 PIDs
//   across frames 1..13 (4 columns each; frames 14..15 return 0x00 and are skipped).
constexpr uint8_t kPidScanColumns = 4;
constexpr uint8_t kPidScanFrames = 15;
constexpr uint8_t kPidScanWords = kPidScanColumns * kPidScanFrames;
constexpr uint8_t kPidScan5Words = 15;
constexpr uint8_t kPidScanNewWords = 52;

constexpr uint8_t kPidScanNewPids[kPidScanNewWords] = {
  0x1C, 0x29, 0x2C, 0x31,
  0x41, 0x45, 0x47, 0x48,
  0x58, 0x5C, 0x60, 0x65,
  0x67, 0x69, 0x6A, 0x6B,
  0x6D, 0x6F, 0x70, 0x83,
  0x87, 0x88, 0x89, 0x8F,
  0x91, 0x93, 0x96, 0x99,
  0x9C, 0x9E, 0xA1, 0xA2,
  0xA4, 0xA7, 0xB3, 0xB7,
  0xBD, 0xC9, 0xCB, 0xCD,
  0xCE, 0xD0, 0xD2, 0xD8,
  0xDB, 0xE0, 0xE3, 0xE7,
  0xE8, 0xE9, 0xEB, 0xF8
};

constexpr uint8_t pidScanNewSlotIndex(uint8_t frame, uint8_t column) {
  return static_cast<uint8_t>(static_cast<uint8_t>(frame - 1U) * kPidScanColumns + column);
}

constexpr uint8_t pidScanNewPid(uint8_t frame, uint8_t column) {
  return (frame < 1 || frame > kPidScanFrames || column >= kPidScanColumns ||
          pidScanNewSlotIndex(frame, column) >= kPidScanNewWords)
             ? 0
             : kPidScanNewPids[pidScanNewSlotIndex(frame, column)];
}

constexpr bool pidScanNewStrictlyAscending(uint8_t index = 0) {
  return index + 1 >= kPidScanNewWords
             ? true
             : (kPidScanNewPids[index] < kPidScanNewPids[index + 1] &&
                pidScanNewStrictlyAscending(index + 1));
}

constexpr uint16_t pidScanRawIndex(uint8_t profile, uint8_t frame, uint8_t column) {
  return static_cast<uint16_t>(
      1U + static_cast<uint16_t>(profile) * kPidScanWords +
      static_cast<uint16_t>(frame - 1U) * kPidScanColumns + column);
}

constexpr uint8_t pidScanPid(uint8_t profile, uint8_t frame, uint8_t column) {
  return profile == 5 ? pidScanNewPid(frame, column) :
         (profile > 5 || frame < 1 || frame > kPidScanFrames || column >= kPidScanColumns ||
          pidScanRawIndex(profile, frame, column) > 0xFFU)
             ? 0
             : static_cast<uint8_t>(pidScanRawIndex(profile, frame, column));
}

constexpr uint8_t pidScanExpectedCount(uint8_t profile) {
  return profile == 5 ? kPidScanNewWords :
         profile == 4 ? kPidScan5Words : kPidScanWords;
}

inline const char* pidScanProfileName(uint8_t profile) {
  return profile == 0 ? "PID_SCAN_1" :
         profile == 1 ? "PID_SCAN_2" :
         profile == 2 ? "PID_SCAN_3" :
         profile == 3 ? "PID_SCAN_4" :
         profile == 4 ? "PID_SCAN_5" : "PID_SCAN_NEW";
}

static_assert(pidScanPid(0, 1, 0) == 0x01 && pidScanPid(0, 15, 3) == 0x3C,
              "PID_SCAN_1 covers 0x01..0x3C");
static_assert(pidScanPid(1, 1, 0) == 0x3D && pidScanPid(1, 15, 3) == 0x78,
              "PID_SCAN_2 covers 0x3D..0x78");
static_assert(pidScanPid(2, 1, 0) == 0x79 && pidScanPid(2, 15, 3) == 0xB4,
              "PID_SCAN_3 covers 0x79..0xB4");
static_assert(pidScanPid(3, 1, 0) == 0xB5 && pidScanPid(3, 15, 3) == 0xF0,
              "PID_SCAN_4 covers 0xB5..0xF0");
static_assert(pidScanPid(4, 1, 0) == 0xF1 && pidScanPid(4, 4, 2) == 0xFF &&
              pidScanPid(4, 4, 3) == 0x00 && pidScanPid(4, 5, 0) == 0x00 &&
              pidScanPid(4, 15, 3) == 0x00,
              "PID_SCAN_5 covers 0xF1..0xFF and skips 0x00 trailing slots");
static_assert(kPidScanNewWords == 52 &&
              pidScanPid(5, 1, 0) == 0x1C &&
              pidScanPid(5, 13, 3) == 0xF8 &&
              pidScanPid(5, 14, 0) == 0x00 &&
              pidScanPid(5, 15, 3) == 0x00 &&
              pidScanExpectedCount(5) == 52 &&
              pidScanNewStrictlyAscending(),
              "PID_SCAN_NEW covers exact 52 sorted unique PIDs across frames 1..13");
