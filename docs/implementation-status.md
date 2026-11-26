# SME105 DCL Studio — current implementation status

**Current installed pair: 26 November 2026,** Android **v2.3.3 / build 36** and ESP32 firmware **v34** (`esp32dev_ble`). Bench flash of v34 BLE, in-place app install, and isolated bench Phone + ESP32 BLE checks are verified; on 26 November 2026 car runs already proved `PIDMAP_23`, `DMR_REG`, `DMR_RAM0..3`, `DMRMAP` (`242E`), `BOTH`, `PID_SCAN_1..5`, and `KOEO_ALT` (`2594`), while **vehicle ECU response for the new v34 `PID_SCAN_NEW` profile remains unverified until vehicle testing.** See the [main README](../README.md). The 9 November 2026 rows below are historical. Old release reports document their own dates.

| Area | Status | Verification boundary |
| --- | --- | --- |
| Native Android application | **v2.3.3 / build 36 installed in place (26 Nov 2026)** | Verified cert match + `adb install -r` on Samsung Galaxy A52s; 179 pre-existing IndexedDB recordings retained; 17-step Lab queue (`01 · PID_SCAN_NEW`), `PID_SCAN_4` 60/16 decode fix, `DMR_RAM1` 29-pair / 8-labeled A/D table, and `.table-scroll` (`overflowX=0`) verified on bench. |
| ESP32 firmware (`esp32dev_ble`) | **v34 BLE flashed & bench-verified (26 Nov 2026)** | Pre-flash 4 MB backup saved; USB `fw=34 profile=BLE` + `PID_SCAN_NEW` in `HELP`, BLE `AUTH OK`, `TX2_BENCH`, zero-TX `LISTEN_9600` (`boot_id=73BC38DA`), and clean disconnect verified on isolated bench. Wi-Fi `esp32dev` compiled cleanly. |
| Direct ESP32 Hotspot | **Owner-reported bench PASS** | Phone paired to ESP32 without router; on isolated output demonstration, local LEDs lit; user accepted result |
| One user-visible password | **Implemented** | WPA2 association plus internally PBKDF2-derived TCP `AUTH`; token UI removed |
| Android/ESP32 long-term Wi-Fi stability | **Not separately certified** | No-internet Android Wi-Fi policy and session persistence need dedicated extended run evidence |
| ECU diagnostic reads/actuator semantics | **Experimental, not verified by bench network test** | Hardware/polarity qualification and timestamped ECU response still needed |
| Historical RAW captures | **Preserved** | Do not delete or rewrite; Android IndexedDB persistent |
| Standalone Python localhost web GUI | **Retired from main** | Old, separate web server and launchers removed; native Android `app/` assets remain essential |
| Python command-line tooling | **Maintained** | Capture/inspect/frame/decode/DTC commands and regression suites remain |

## Verification snapshot

- JavaScript offline/mobile/transport tests: **273 pass, 3 skipped** in the current November 9 checkout; no failures. Repeat after changes.
- Python suite before retiring the old GUI: **312 pass, 10 skipped**. After GUI removal and fixture separation: **297 pass, 10 skipped** locally in current-tree verification; clean checkout runs **293 pass, 14 skipped**, all with zero failures.
- Android Gradle JVM unit tests and `assembleDebug`: **PASS**; 105 APK web assets byte-identical to the source at acceptance.
- PlatformIO Wi-Fi build: **PASS**; physical USB v29 flash/verify **PASS**.
- No vehicle ECU operation was authorized or needed for the Wi-Fi bench acceptance.

## Remaining validation

1. Capture sustained direct-AP stability and disconnect/reconnect safety in a documented bench run; Android may classify this as a no-Internet network.
2. Verify exact MAX487 electrical levels, protection, polarity, ground and vehicle connector before any car DCL session.
3. Validate each experimental request/response profile on this precise SME105 ECU, keeping raw events and operator actions; never infer support from another Ford EEC-IV revision.
4. Promote sensor units/formulas, DTC interpretations and memory offsets only after repeatable evidence.
