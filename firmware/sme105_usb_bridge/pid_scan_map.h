#pragma once
#include <stdint.h>

// Five fixed read-only PID discovery scan profiles covering 0x01..0xFF.
// Scans 1..4 request 4 columns in frames 1..15 (60 PIDs each).
// Scan 5 requests 0xF1..0xFF (15 PIDs) in frames 1..4; 0x00 slots are skipped.
constexpr uint8_t kPidScanColumns = 4;
constexpr uint8_t kPidScanFrames = 15;
constexpr uint8_t kPidScanWords = kPidScanColumns * kPidScanFrames;
constexpr uint8_t kPidScan5Words = 15;

constexpr uint16_t pidScanRawIndex(uint8_t profile, uint8_t frame, uint8_t column) {
  return static_cast<uint16_t>(
      1U + static_cast<uint16_t>(profile) * kPidScanWords +
      static_cast<uint16_t>(frame - 1U) * kPidScanColumns + column);
}

constexpr uint8_t pidScanPid(uint8_t profile, uint8_t frame, uint8_t column) {
  return (profile > 4 || frame < 1 || frame > kPidScanFrames || column >= kPidScanColumns ||
          pidScanRawIndex(profile, frame, column) > 0xFFU)
             ? 0
             : static_cast<uint8_t>(pidScanRawIndex(profile, frame, column));
}

constexpr uint8_t pidScanExpectedCount(uint8_t profile) {
  return profile == 4 ? kPidScan5Words : kPidScanWords;
}

inline const char* pidScanProfileName(uint8_t profile) {
  return profile == 0 ? "PID_SCAN_1" :
         profile == 1 ? "PID_SCAN_2" :
         profile == 2 ? "PID_SCAN_3" :
         profile == 3 ? "PID_SCAN_4" : "PID_SCAN_5";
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
