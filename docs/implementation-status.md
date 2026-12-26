# SME105 DCL Studio — current implementation status

**Current installed pair: 26 November 2026,** Android **v2.3.3 / build 36** and ESP32 firmware **v34** (`esp32dev_ble`). Bench checks and on-vehicle runs on the 1998 Escort SME-105 ECU passed (`10/10 VALID` Stage 1+2 + `8/8 VALID` evening warm-idle: `ALL`, `6/6 PID_SCAN_NEW`, `DMR_RAM1`, `0` lost RX bytes); repo source also adds `0x0110..0x0111` `IEGR` annotation and syncs `scripts/decode_live_pids.py` `BITMAP_1` bits `3`/`7`. Per-bit OEM meanings for `BITMAP_0/1` and `FMEM_FLAGS/2` remain unverified, and a timed `ALL` capture is still needed to observe clutch, gear, brake, and A/C+blower switches. See the [main README](../README.md) and [evidence summary](sme105-pid-scan-and-ad-map-2026-11-26.md). The 9 November 2026 rows below are historical. Old release reports document their own dates.

| Area | Status | Verification boundary |
| --- | --- | --- |
| Native Android application | **v2.3.3 / build 36 installed in place (26 Nov 2026)** | Verified cert match + `adb install -r` on Samsung Galaxy A52s; `179+` IndexedDB recordings retained; `18/18 VALID` car runs across Stage 1+2 and evening idle. Post-session decoder source adds `0x0110` `IEGR` label (`installed APK remains 2.3.3 / 36`). |
| ESP32 firmware (`esp32dev_ble`) | **v34 BLE vehicle-tested (`8/8 VALID`, 26 Nov 2026)** | Bench checks (`fw=34`, `TX2_BENCH`, `LISTEN_9600`) and on-car `ALL`, `6/6 PID_SCAN_NEW`, `DMR_RAM1` passed (`0` lost bytes), proving 50/52 new PIDs are static and isolating `0x1C` & `0x2C`. Wi-Fi `esp32dev` compiled cleanly. |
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
