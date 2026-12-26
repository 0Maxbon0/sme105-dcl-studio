# EscortScope 2.8.0 (42) + Smart Shift & ESP32 Bridge v38 (BLE) — Deployment Report

**Date / Time:** 2026-12-19 20:26 EET  
**Project root:** `/home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL`  
**Vehicle:** 1998 European Ford Escort Mk6, 1.6 16v Zetec-E, EEC-IV (`97AB-12A650-KA`, SME105 / KALE), iB5 5-speed manual  
**Android device:** Samsung Galaxy A52s (`SM-A528B`), Android 14 (SDK 34), ADB serial `RZCRB06S0JH`  
**ESP32 bridge:** `/dev/ttyUSB0` (`usb-Silicon_Labs_CP2102_USB_to_UART_Bridge_Controller_0001-if00-port0`)  
**Secrets policy:** No passwords, passphrases, tokens, BLE PINs, or pairing credentials are included in this report.

---

## 1. Deployment Summary

| Item | Before | After |
| --- | --- | --- |
| Android package | `com.maximizotech.sme105dclstudio` | `com.maximizotech.sme105dclstudio` (UID `10372` preserved) |
| Android version | `2.3.5` (`versionCode=38`) | `2.8.0` (`versionCode=42`) + **Smart Shift** (`ECO` / `LIGHT` / `TURBO`) |
| APK signing cert SHA-256 | `bf29b03fa7c5e7b4003a4df0fce71e4e1b6fe1ea81657542450a955722194505` | Identical (`bf29b03fa7c5e7b4003a4df0fce71e4e1b6fe1ea81657542450a955722194505`, APK v2 scheme) |
| ESP32 firmware | `fw=35` (`profile=BLE`) | **`fw=38`** (`profile=BLE`, `esp32dev_ble`) |
| Active ESP32 boot slot | `app0` @ `0x010000` | `app0` @ `0x010000` (unchanged) |
| Historical recordings (`eeciv-recordings`) | **206 captures / 17,102 chunks** | **206 captures / 17,102 chunks** (0 missing, 0 added, 0 modified) |
| Diagnostics journal (`sme105-diagnostics`) | `runs=115`, `events=16246`, `raw=1105095`, `samples=1767328`, `warnings=165` | `runs=117`, `events=16351`, `raw=1105131`, `samples=1767328`, `warnings=165` (startup/BLE test runs appended; 0 historical records lost) |

### Selected Firmware Transport & Justification
- **Selected:** `ESP32-v38-BLE-app.bin` (`1,090,400` bytes, `esp32dev_ble`, SHA-256 `356e2b7344194d72df1a63f09f4956676a08919f49e7f7cbc2abe39689dbd614`).
- **Justification:** Pre-flash USB inspection confirmed the existing board ran `fw=35` with `profile=BLE` (`BLE_STATUS enabled=1`, `WIFI_STATUS` returned `DENIED unsupported_build_wifi_disabled`), and the phone was already paired with `SME105-DCL` (`00:4B:12:3B:2B:FA [LE]`). The Wi-Fi image was NOT flashed.

---

## 2. Release Artifacts & Backups (Absolute Paths)

### Original Release Folder (Preserved Untouched)
- `/home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL/build/EscortScope-2.8.0-SMART/`
  - All 7 files in `SHA256SUMS` verified `OK`.

### New Smart Shift Build (Separate Release Folder)
- `/home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL/build/EscortScope-2.8.0-SMART-SHIFT/EscortScope-2.8.0-smart-shift-debug.apk`
  - SHA-256: `d5f64e8f56720e1448d40ca122f87bac1f37e2ac2382fc3575f3b11693172526`
- `/home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL/build/EscortScope-2.8.0-SMART-SHIFT/SHA256SUMS`

### Immutable Timestamped Backups (`chmod 444`, Verified)
- Backup root: `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/`
- **Android backup:** `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/android/`
  - `appdata_pre_upgrade_2.3.5.tar` — `572,982,784` bytes (`33,788` tar entries, `366` LevelDB `.ldb` files, `33,201` blob files, `16,100` CSV chunk blobs, `2,048,722` CSV rows across `39` channels). SHA-256: `93b84c305423041bc28e95565438ba4ce77c6aa5ce88165757e4ba391d94b638`
  - `installed-2.3.5-code38-base.apk` — `5,444,689` bytes. SHA-256: `32ed1c2371ec8a2e9217df464a2aded91d193952d1014dd92fc00989812d9c9e`
  - `SHA256SUMS`
- **ESP32 backup:** `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/esp32/`
  - `esp32-fw35-ble-full-4MB.bin` — `4,194,304` bytes (`0x400000`). SHA-256: `e8d90ae815fd659cc169d182a03f5699dce34e33cc923d81a11b76733bafa0d8`
  - `bootloader_0x1000.bin` — `28,672` bytes (`8b1e3175...`)
  - `partitions_0x8000.bin` — `4,096` bytes (`f3134b74...`)
  - `nvs_0x9000.bin` — `20,480` bytes (`83f058de...`)
  - `otadata_0xe000.bin` — `8,192` bytes (`837fbcf8...`)
  - `app0_fw35_0x10000.bin` — `1,310,720` bytes (`1270b452...`, valid checksum & hash)
  - `SHA256SUMS`
- **Verification outputs & screenshots:** `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/verification/`
  - `pre_upgrade_recordings.json`, `post_upgrade_recordings.json`, `appdata_tar_listing.txt`
  - `esp32_v38_boot.log`, `esp32_v38_capabilities.txt`
  - `ble_integration_results.json`, `ble_integration_results_v2.json`, `ble_integration_tests_3_to_6_v2.json`
  - `phone_history_2.8.0.png`, `phone_cluster_portrait_smart_turbo.png`, `phone_cluster_landscape_smart_light.png`
  - `sim_cluster_390_turbo.png`, `sim_cluster_844_light.png`

---

## 3. ESP32 Chip Identification & Verified Flash Layout

- **Chip:** `ESP32-D0WD-V3 (revision v3.1)`, Dual Core 240 MHz, 40 MHz crystal, 3.3V
- **Base MAC:** `00:4b:12:3b:2b:f8` (BLE MAC: `00:4b:12:3b:2b:fa`)
- **Flash:** 4 MB (`Manufacturer: 5e`, `Device: 4016`), `DIO` mode, `40 MHz`

| Partition | Type / Sub | Offset | Size | Status After Flash |
| --- | --- | --- | --- | --- |
| `bootloader` | — | `0x001000` | `0x007000` (28 KB) | Untouched |
| `partitions` | — | `0x008000` | `0x001000` (4 KB) | Byte-for-byte identical (`OK`) |
| `nvs` | `0x01 / 0x02` | `0x009000` | `0x005000` (20 KB) | Byte-for-byte identical (`OK`) |
| `otadata` | `0x01 / 0x00` | `0x00e000` | `0x002000` (8 KB) | Byte-for-byte identical (`OK`, slot0 `seq=1, state=0x2`) |
| `app0` (`ota_0`, **active**) | `0x00 / 0x10` | `0x010000` | `0x140000` (1,310,720 B) | Flashed `ESP32-v38-BLE-app.bin` (1,090,400 B), `verify_flash OK` |
| `app1` (`ota_1`) | `0x00 / 0x11` | `0x150000` | `0x140000` (1,310,720 B) | Untouched |
| `spiffs` | `0x01 / 0x82` | `0x290000` | `0x160000` (1,441,792 B) | Untouched |
| `coredump` | `0x01 / 0x03` | `0x3f0000` | `0x010000` (64 KB) | Untouched |

---

## 4. Smart Shift Calibration (1998 Ford Escort 1.6 16v Zetec-E, iB5 5-Speed)

Cross-checked factory Ford iB5 ratios (`3.58 : 1.93 : 1.28 : 0.95 : 0.76`, final drive `3.82:1`, 90 PS @ 5,500 rpm, 134 Nm @ 3,000 rpm) against **447,163 real logged `(N, VS)` samples** from this car's historical backup:

| Gear | Factory/Model Ratio `rpm/(km/h)` | Empirical Peak from Car Logs | Samples | ECO (Fuel Saver) Up | LIGHT (Daily) Up | TURBO (Best Speed) Up |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| **G1** | `128.3` | `129.3` | 70,049 | `2400 rpm / 19 km/h` | `3000 rpm / 23 km/h` | `5700 rpm / 44 km/h` |
| **G2** | `69.1` | `69.1` | 149,605 | `2250 rpm / 33 km/h` | `3000 rpm / 43 km/h` | `5650 rpm / 82 km/h` |
| **G3** | `45.9` | `45.9` | 135,837 | `2150 rpm / 47 km/h` | `2950 rpm / 64 km/h` | `5600 rpm / 122 km/h` |
| **G4** | `34.0` | `34.0` | 21,988 | `2100 rpm / 62 km/h` | `2900 rpm / 85 km/h` | `5550 rpm / 163 km/h` |
| **G5** | `27.2` | *(top gear)* | — | Top gear | Top gear | Top gear |

- Downshift RPMs (with over-rev guard blocking landing RPM > 5,300):
  - **ECO:** G2 `1150` (17 km/h), G3 `1350` (29 km/h), G4 `1450` (43 km/h), G5 `1500` (55 km/h)
  - **LIGHT:** G2 `1250` (18 km/h), G3 `1550` (34 km/h), G4 `1700` (50 km/h), G5 `1850` (68 km/h)
  - **TURBO:** G2 `2000` (29 km/h), G3 `2600` (57 km/h), G4 `2900` (85 km/h), G5 `3100` (114 km/h)
- Added files: `app/js/smart-shift.js`, `app/tests/smart-shift.test.mjs`. Modified files: `app/js/cluster.js`, `app/index.html`, `app/cluster.css`, `app/sw.js`.
- Gear is inferred strictly from live synchronized `RPM / speed` (±9.5% tolerance); clutch-in or stale/disconnected signals fail closed (`N` / `—`). Load boost raises upshift RPM under heavy throttle in `ECO` & `LIGHT`. Throttle closure (`apt === -1`) suppresses upshift prompts.

---

## 5. Verification Matrix (Honest 4-Way Classification)

### 1. Verified on Physical Hardware
- **ESP32 v38 flash & safety:** `write_flash` at `0x10000`, `verify_flash OK`, `partitions`/`nvs`/`otadata` byte-for-byte untouched, clean boot (`rst:0x1`, `BOOT SME105_USB_BRIDGE_V1 no_auto_tx=1 DE=LOW`), zero boot loops/WDT/brownouts/panics.
- **ESP32 v38 read-only capabilities:** `fw=38`, `smart=1`, `dash=1`, `rx_batch=1`, `pad_evidence=2`, `live_all=1`, `profile=BLE`, `DE=LOW`, `auto_tx=0`, `session=0`, `armed=NONE`, `fault=0`, `out_overflow=0`, `BLE_STATUS enabled=1`, `ARM_SMART`/`READ_SMART` in `HELP`, 10s idle silence `0 bytes`.
- **Android in-place upgrade & data preservation:** `adb install -r` succeeded (twice: initial 2.8.0 and Smart Shift rebuild). `206/206` captures and `17,102/17,102` chunks preserved identically (`MISSING=0, ADDED=0, CHANGED=0`). Spot-checked CSV/raw exports for 3 old `ALL` recordings (Nov 29: `79,835` rows, Nov 11: `1,205` rows, Nov 06: `1,919` rows) — exact match. Replayed all 3 historical recordings in live UI (`319.7s/639.4s` RPM 1764 / 38.4 km/h, `231.9s/463.8s` RPM 940 / 8.2 km/h, `27.9s/55.7s` RPM 0 / 0.0 km/h).
- **Physical Phone ↔ ESP32 BLE integration:**
  - Initial connect/auth/handshake: **PASS** (`4.5s`, `link=1 authenticated=1 controller=1 payload=244`, `smartStartDisabled=false`, single `BridgeConnectionService` foreground instance).
  - Manual disconnect: **PASS** (`3.0s`, `link=0`, foreground service stopped cleanly).
  - Discovery picker reconnect (`SME105-DCL`): **PASS** (`12.1s`, `link=1 authenticated=1 controller=1 payload=244`).
  - Background / Home switch (15s): **PASS** (`allLinked=true` across 5/10/15s, single foreground service).
  - Screen-off / Dozing (15s): **PASS** (`allLinked=true` across 5/10/15s, single foreground service).
  - ESP32 `REBOOT` recovery: **PASS** (clean `rst:0xc` reboot, phone auto-reconnected & re-authenticated in `7.8s` to `link=1 authenticated=1 payload=244`, note: UI header was still transitioning from `DISCONNECTED` at snapshot time `t=7.8s` with `controller=0` before handshake resend).
  - Final BLE sanity check with new Smart Shift APK: **PASS** (`link=1 authenticated=1 controller=1 payload=244`, `fw=38 smart=1 dash=1 DE=LOW`, clean disconnect afterward).
- **Physical Samsung A52s Smart Shift UI:** All 6 Live modes selectable (`LIVE`, `LIVE2`, `LIVE3`, `ALL`, `DASH`, `SMART`). Verified `ECO`, `LIGHT`, `TURBO` in real portrait (`411×866`) and real landscape (`880×372`) with `outside: []`, `overlap: []`, Play/Pause verified (`2098 → 2137` paused cleanly), and real screenshots saved.

### 2. Verified Through Software Simulation
- JavaScript test suite (`npm test`): **413 passed, 0 failed, 9 skipped** (422 total, including `smart-shift.test.mjs`, `cluster.test.mjs`, `dash.test.mjs`, `smart.test.mjs`, `offline-package.test.mjs`).
- Python host suite (`PYTHONPATH=src .venv/bin/python -m unittest discover -s tests`): **338 passed, 0 failed, 2 skipped** (340 ran).
- Android unit tests (`gradlew testDebugUnitTest`): **BUILD SUCCESSFUL** (all passed).
- Playwright layout verification across 3 modes × 6 viewports (`390×820`, `844×390`, `320×568`, `640×320`, `412×915`, `915×412`): **18/18 PASS** (0 clipped, 0 overlapping).

### 3. Verified Through Source-Code Inspection
- IndexedDB schemas unchanged (`eeciv-recordings` v1, `sme105-diagnostics` v1).
- `BridgeConnectionService` manifest flags (`exported=false`, `stopWithTask=false`, `foregroundServiceType=connectedDevice`).
- `SMART` protocol commands (`ARM_SMART`, `READ_SMART`) and fixed 45-slot / 29-channel map (theoretical 51.43 / 120 / 360 ms; `DASH` 24 ms).
- Zero vehicle commands sent during deployment or verification.

### 4. Pending Actual Vehicle Validation
- Live on-vehicle `SMART DASH` acquisition (`verified=45`, all 29 channels in exported CSV, real timestamp gaps).
- Real on-road Smart Shift gear detection & `ECO` / `LIGHT` / `TURBO` shift-point validation (especially G5 highway ratio, since logs reached ~75 km/h max).
- Phone-call interruption persistence (not tested without placing a real call).
- Analysis detail chart rendering on historical recordings (`#sensor-chart`) was not visually exercised via CDP during this run (CSV/raw export and offline replay scrubbing were verified).

---

## 6. Manual Samsung Phone Settings Recommended

1. **Battery optimization:** EscortScope is currently **`NOT_IN_DOZE_WHITELIST`**. On the Galaxy A52s:
   - *Settings → Apps → EscortScope → Battery → **Unrestricted***
   - *Settings → Device care → Battery → Background usage limits → Never sleeping apps → add **EscortScope***
2. **Notifications:** Logcat showed `NotificationService: Suppressing notification from package com.maximizotech.sme105dclstudio by user request.` Enable notifications for EscortScope so the foreground connection notification stays visible during long drives.
3. **First-time Bluetooth reconnect note:** Tapping manual **Disconnect** intentionally clears the remembered BLE device so you can choose another bridge; tapping **Connect** afterwards opens the Bluetooth picker dialog to tap `SME105-DCL`.

---

## 7. Rollback Instructions

### ESP32 Rollback to `fw=35` (BLE)
Use the verified backup (app slot only — preserves NVS & partition table):
```bash
/home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL/.venv/bin/python \
  /home/maxim/.platformio/packages/tool-esptoolpy@2.40900.250804/esptool.py \
  --chip esp32 --port /dev/ttyUSB0 --baud 460800 \
  write_flash --flash_mode dio --flash_freq 40m --flash_size detect \
  0x10000 /home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/esp32/app0_fw35_0x10000.bin
```
*(Full 4 MB disaster-recovery image is also preserved at `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/esp32/esp32-fw35-ble-full-4MB.bin`.)*

### Android Rollback (Preserve Data!)
- **Do NOT** run `adb uninstall` or `pm clear`.
- To roll back to the original prepared `2.8.0` (without Smart Shift), same `versionCode=42` & signature:
  ```bash
  /home/maxim/.local/share/android-sdk/platform-tools/adb -s RZCRB06S0JH install -r \
    /home/maxim/maximizotech/sme105/sme105-fw-review-FORupdGL/build/EscortScope-2.8.0-SMART/EscortScope-2.8.0-debug.apk
  ```
- Rolling back to `2.3.5` (`versionCode=38`, `/home/maxim/maximizotech/sme105/backups/escortscope-deploy-20261219-200223/android/installed-2.3.5-code38-base.apk`) would require a downgrade flag and carries risk — only do so if necessary while keeping `appdata_pre_upgrade_2.3.5.tar` safe.
