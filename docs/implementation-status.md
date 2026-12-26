# EscortScope — Implementation Status

**Current installed & verified pair (26 December 2026):** Android **`EscortScope 2.13.0`** (`versionCode 47`) and ESP32 BLE firmware **`v40`** (`esp32dev_ble`), verified on a **1998 European Ford Escort Mk6 1.6 16v Zetec-E (`EEC-IV SME-105` / `97AB-12A650-KA`)**.

| Area | Status | Notes / Verification |
|---|---|---|
| **Android App (`EscortScope 2.13.0` / build 47)** | **Installed & Verified** | Installed in-place (`adb install -r`, UID `10372`, all 211+ IndexedDB captures preserved). Two clean live modes (`ALL · 29 @ 5.6 Hz` & `SMART · 20 Hz`), Instrument Cluster with stabilized Smart Shift (`DSDRPM` neutral guard + hysteresis/dwell), 6 confirmed bit-flag cards with `0/1` charts, and Guided Switch & Sensor Test panel. |
| **ESP32 Firmware (`v40`, `esp32dev_ble`)** | **Flashed & Verified** | Flashed app-only at `0x10000` (NVS preserved). `live_all_map.h` upgraded to 29 active channels (10 dead/auto channels removed; 16 key diagnostic PIDs doubled to ~5.6 Hz). `RX_SILENCE` (`fault=19`) is rearmable via `RESET_IDLE`; idle TCP drops do not increment `transport_lost`. |
| **BLE Transport (NimBLE NUS)** | **Primary Vehicle Profile** | Active on-vehicle transport with `AUTH OK`, `TX2_BENCH`, `TX_PAD` (`evidence=2`), `RXB` batching, and non-fatal diagnostic journal backpressure handling. |
| **Direct Wi-Fi SoftAP (`esp32dev`)** | **Separate Build Profile** | Compiles cleanly (`SME105-DIRECT-2BF8`, `10.77.13.1:8765`, WPA2 + derived `AUTH`, 30 s retained-session resume). Not concurrent with BLE in one image. |
| **SME-105 Bit & Switch Mapping** | **Field-Tested (26 Dec 2026)** | 6 bit flags promoted to live cards (`Fuel pump`, `Canister purge`, `Power steering`, `Decel / Overrun`, `MAF fallback`, `IAT fallback`). Timed switch capture confirmed no clutch/brake/gear switch on `INDS`/`BITMAP_0 b6` and proved A/C wiring currently bypasses the PCM. `BITMAP_0 b9` confirmed as 4.0 s high-RPM (`>= 3500 RPM`) latch. |
| **255-PID Sweep & A/D RAM Map** | **Completed (26 Nov 2026)** | Full `0x01..0xFF` scan + `DMR_RAM1` mapped all 9 active 10-bit A/D pairs and isolated `0x1C` and `0x2C` as the only two dynamic extra PIDs ([report](sme105-pid-scan-and-ad-map-2026-11-26.md)). |
| **Python CLI & Host Verification** | **Maintained** | Offline DCL/DMR decoders, C++ native map-parity proof, and regression suites (`src/ford_dcl/`, `scripts/`, `tests/`). |
| **KiCad PCB R0 / R1** | **Review-Only Concept** | Editable schematics/layouts in `hardware/`; not fabricated or vehicle-qualified. |

## Verification Snapshot (`2.13.0` + `fw=40`)

- **JavaScript test suite (`npm test`):** **424 pass, 0 fail** (9 private-capture skipped).
- **Python test suite (`unittest`):** **341 pass, 0 fail** (2 skipped), including native C++ `g++` proof that `live_all_map.h == app/js/pids.js == scripts/decode_live_pids.py`.
- **Android Gradle (`testDebugUnitTest assembleDebug`):** **BUILD SUCCESSFUL**; signing cert SHA-256 verified.
- **PlatformIO (`esp32dev_ble`):** **SUCCESS** (`1,083,849` bytes); flashed to `/dev/ttyUSB0` @ `0x10000` and verified live `STATUS ... DE=LOW fault=0 profile=BLE fw=40`.

## Open Items

1. Reconnect vehicle A/C request circuit to the PCM and verify `BITMAP_1` bit 2/3 + `BITMAP_0` bit 11 (`WAC`) + `DSDRPM` idle-up via Guided Switch Test.
2. Replace/repair upstream 4-wire Zirconia oxygen sensor (`DTC 172`) and verify `IEGO1` switching, `BITMAP_1` bit 0 (`Closed Loop`), and clearing of `FMEM_FLAGS` bit 1.
3. Optionally investigate `PID 0x1C` (10-bit supply voltage candidate) and `PID 0x2C` in a future diagnostic profile.
