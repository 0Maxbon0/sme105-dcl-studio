# EscortScope — product identity and release

**26 November 2026 · Android v2.3.3 (build 36) · ESP32 firmware v34 (`esp32dev_ble`)**

Firmware v34 (`esp32dev_ble`) is flashed and bench-verified on 26 November 2026 (DCL wires disconnected). EscortScope 2.3.3 (build 36) installs in place over 2.3.2 with all 179 pre-existing IndexedDB recordings retained, adds `PID_SCAN_NEW` (variant `42`, 52 newly discovered non-zero PIDs) as Engineering Lab step `01` (`Field Experiment Queue (1–17)`), fixes the `app/js/frame-inspector.js` false `00 00` CART sync bug (recovering all 60 PIDs / 16 non-zero on real capture `PID_SCAN_4`), labels 8 observed SME-105 10-bit A/D RAM pairs (`0x0108..0x0119`) in the inspector and JS/Python decoders, and wraps inspector tables in `.table-scroll` for mobile layout (`overflowX=0`). Car runs on 26 November 2026 already proved `PID_SCAN_1..5`, `PIDMAP_23`, `DMR_REG`, `DMR_RAM0..3`, `DMRMAP`, `BOTH`, and `KOEO_ALT` (`2594`); **vehicle ECU response for `PID_SCAN_NEW` remains unverified until vehicle testing.** Android v2.3.2 (build 35) / v33, v2.3.1 (build 34) / v32, and v2.2.1 (build 31) / v30 remain historical.

EscortScope is an independent Ford Escort SME-105 / EEC-IV diagnostic research product made by Basita (بسيطة). Product-specific steel blue, a gauge icon and automotive layouts distinguish it from the company brand; original Basita typography, semantic colors, motion and sonic identity provide a consistent endorsement. The company identity is not replaced by the product and neither identity implies Ford affiliation.

## Design system

- Product palette: steel blue #203B50 and light diagnostic action #2C4F7B; official Basita Canvas/Ink backgrounds and Lagoon/Mineral selection accents. Shared Basita 8px control radius, 16px card radius, 48px touch targets and 4/8px spacing rhythm.
- Basita assets: pinned release 1.0.0-rc.3 / commit 0d39988; exact source and SHA-256 in [provenance](../app/brand/provenance.json). Font license files are retained.
- v2.1 layout: compact vehicle and connection panels, four direct data-set choices synchronized with the original select, earlier live readings, shorter navigation labels and shared component roles. Dataset selection keeps existing persistence and disabled-state behavior.
- Startup: genuine readiness gate for local storage, recovery and initial dashboard data. No artificial minimum duration; recovered capture Stop remains available without waiting for optional history.
- Header: original English Unravel motion, cropped and scaled for the header; four-second completed-logo hold, 7.63-second cycle, muted, offline, both themes. Reduced motion and background visibility pause playback.
- The original brand sound is available as an explicit preview; no automatic sound during diagnosis.
- The product and Basita artwork remain owner-controlled; source publication does not grant a general redistribution or trademark license.

## Compatibility

Android package ID `com.maximizotech.sme105dclstudio` and existing storage keys are intentionally unchanged. Install updates in place, not by uninstalling. New exports continue to use `Download/Escort SME-105 Diagnostic Lab`; existing exports in `Download/SME105 DCL Studio` are not moved or deleted. Protocol identifiers and stored credentials are unchanged.

## Verified release boundaries

Android 2.1.1 build 29 installed on Samsung Galaxy A52s; 135 saved recordings were visible after update. Browser motion tests passed startup gating, looping, both themes and reduced motion. The 2.1 redesign passed 48 screen checks across four widths and both actual theme settings; direct dataset selection was verified in browser and regression tests. JavaScript tests recorded 324 passes, 3 skips and no failures. Android debug assembly passed. See [firmware documentation](../firmware/sme105_usb_bridge/README.md) for v30 and the isolated BLE test. These are not vehicle qualification. Debug APKs and private field evidence stay local; publication of a distributable signed app is a separate step.

## Repository

The current remote is [sme105-dcl-studio](https://github.com/0Maxbon0/sme105-dcl-studio). The product name is independent of the repository slug; a rename can be handled separately without disrupting existing links.

## v2.1.1 — historical results and recording access

Restored diagnostic verdicts remain historical and do not raise a live-capture warning at startup. Invalid recordings retain their original verdict and explicit warning during offline review. Saved recordings are accessible directly below the live controls and through History, including during connection-only background recovery. Playback controls are enabled only after the initial sample is ready. Vehicle operation guards remain intact. Android in-place installation and cold launch, 135 retained recordings, opening an existing 43.8-second session, seeking to 21.9 seconds, and returning to live mode were verified on the connected phone. JavaScript: 324 passed, 3 skipped. No new vehicle test performed.

## v2.2.0 — shared interaction components

All 22 ordinary application select fields use the same EscortScope/Basita-themed choice sheet; the remaining data-set selector already uses direct segmented buttons. Original field values, change handlers, disabled states and storage are retained. Recording lists show structured metadata grouped by date with search and All / With readings / Valid / Unverified filters. Settings toggles, range controls, progress indicators, disclosure controls and related list surfaces use the same design foundations. Native Android file and date pickers remain OS-owned. The browser matrix passed 48 screen checks and 128 opened-picker checks (16 available pickers, four widths, both themes); unavailable/disabled fields retain their guards. Android v2.2.0 build 30 was installed in place. On the phone, all 135 original recording entries appeared across eight date groups; the With readings filter found 18 entries and offline review loaded an existing 43.8-second capture. JavaScript: 325 passed, 3 skipped, no failures. No firmware change or new vehicle test.

## v2.2.2 — protocol bindings (source only)

Source fixes the one-shot PID-map command, capture watchdogs, retained-session prompts, numeric fault names, listen-session identity, and LIVE3 decoding. Firmware is v31. This source has not been flashed or installed. No new vehicle test.

## v2.2.1 — recording completion and review eligibility (historical install)

The ordinary offline readings library includes finished captures with saved PID samples and excludes explicitly failed, blocked, simulated and empty captures. Original engineering archives remain intact. Legacy captures missing sample counts are checked against the original CSV using the existing read-only index. Complete/Incomplete labels and filters describe review completion; an operator can mark an incomplete recording complete and undo that mark. The annotation is persisted separately from the original verdict, raw transcript and CSV, and does not authenticate the diagnosis. Android build 31 installed in place; actual phone validation retained all 135 captures, exposed 32 reviewable recordings (15 complete, 17 incomplete), and verified mark/undo with the original verdict unchanged. JavaScript: 326 passed, 3 skipped, no failures. No firmware change or vehicle test.


## v2.3.3 — v34 `PID_SCAN_NEW` (52 new PIDs), CART sync timing fix & verified A/D RAM map

Android v2.3.3 / build 36 and ESP32 firmware v34 (`esp32dev_ble`) are bench-verified on 26 November 2026. Appends firmware `PID_SCAN_NEW` (`42`, 52 newly discovered non-zero PIDs `0x1C..0xF8` across frames `1..13`), updates the Lab Field Experiment Queue to 17 steps (`01 · PID_SCAN_NEW` in Stage 1 `koer_stationary`), fixes `frame-inspector.js` false `00 00` CART sync splitting via timing and parity checks (recovering 60/60 PIDs and 16 non-zero PIDs on `PID_SCAN_4`, 73 total / 52 new across `0x01..0xFF`), annotates 8 observed SME-105 10-bit A/D pairs (`0x0108..0x0119`), and adds `.table-scroll` table wrappers (`docs/sme105-pid-scan-and-ad-map-2026-11-26.md`). Pre-flash 4 MB ESP32 backup, USB `fw=34 profile=BLE`, cert-verified `adb install -r` retaining 179 saved IndexedDB recordings, `AUTH OK`, `TX2_BENCH` pass, zero-TX `LISTEN_9600` (`VALID`, `boot_id=73BC38DA`), `PID_SCAN_4` 60/16 decode, `DMR_RAM1` 29-pair / 8-labeled A/D inspection (`overflowX=0`), and clean disconnect passed on the isolated bench (`0` console errors/exceptions).

## v2.3.2 — v33 255-PID scan queue, BLE usb_skipped fix, 60-slot DMR & A/D preview

Android v2.3.2 / build 35 and ESP32 firmware v33 (`esp32dev_ble`) are bench-verified on 26 November 2026. Fixes BLE/Wi-Fi `usb_skipped` transport blocking in `controller.js`, unifies 8-char uppercase hex `boot_id` across `EVENT session=`, `TX_PAD`, `END`, and `RESUME`, clears per-session counters in `beginSession()`, updates the Lab Field Experiment Queue to steps `01–16` (`PID_SCAN_1..5`, `PIDMAP_23`, `DMR_RAM1..3`, `BOTH`, `ECU_STATUS`, `STOP_PID_FLOW`, `CLEAR_A1`, `CLEAR_F4`, `CHANGE_BAUD`, `GO_OFFLINE`), adds `Non-zero / New only` PID Scan filtering, fixes frames `12..15` DMR timing fallback (60/60 addresses), and renders candidate 10-bit 8061 A/D pairs for `DMR_RAM1`. Pre-flash 4 MB ESP32 backup, USB `fw=33 profile=BLE`, cert-verified `adb install -r` retaining 166 saved IndexedDB recordings, `TX2_BENCH`, zero-TX `LISTEN_9600` (`VALID`, `boot_id` match), `DMR_RAM1` 60-address / 29-pair inspector, Bluetooth off/on recovery, and `REBOOT` passed on the isolated bench (`0` uncaught exceptions).

## v2.3.1 — ordered Engineering Lab queue & moved Output State Check

Android v2.3.1 / build 34 updates the Engineering Lab UI around the ordered 4-stage SME-105 Field Experiment Queue (steps 01–14) with explicit mode-exit and key-cycle rules, adds 1-tap jump buttons to proven Live and Faults & Self-Tests tabs, moves the Output State Check checklist into `#view-codes`, and collapses the legacy 33-command explorer and workflows into `#lab-explorer-archive`. ESP32 firmware remains verified v32 (`esp32dev_ble`); no firmware change.

## v2.3.0 — firmware v32 inspector and passive monitor (bench-verified install)

Android v2.3.0 / build 33 (in-place install over v2.2.2) and firmware v32 (`esp32dev_ble`) are bench-verified on 26 November 2026. This release adds gated 235E PID-map discovery and three bounded DMR windows, live IW1 status display, raw-byte DMR/PID-map inspection, zero-TX LISTEN_9600 and firmware-gated OBSERVE controls, conditional RESET_IDLE, and KOER Bit 14 / operator checklist improvements. Firmware v30/v31 compatibility remains. Isolated bench E2E verified BLE identity (`fw=32`, `profile=BLE`, `ble_auth=1`), `TX2_BENCH`, zero-TX `LISTEN_9600`, 2x Bluetooth off/on cycles, `REBOOT`, and retained IndexedDB recordings (`Console error count: 0`). Vehicle ECU response on the car for the new v32 profiles remains unverified until vehicle testing.
