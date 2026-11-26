# EscortScope — product identity and release

**26 November 2026 · Android v2.3.1 (build 34) · ESP32 firmware v32 (`esp32dev_ble`)**

Firmware v32 (`esp32dev_ble`) remains flashed and bench-verified on 26 November 2026 (DCL wires disconnected). EscortScope 2.3.1 (build 34) installs in place over 2.3.0 with all saved IndexedDB recordings retained, redesigning the Engineering Lab into an ordered 4-stage Field Experiment Queue (1–14) and moving Output State Check to Faults & Self-Tests. Vehicle ECU response on the car for the new v32 profiles remains unverified until vehicle testing. Android v2.2.1 (build 31) and firmware v30 remain historical.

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


## v2.3.1 — ordered Engineering Lab queue & moved Output State Check

Android v2.3.1 / build 34 updates the Engineering Lab UI around the ordered 4-stage SME-105 Field Experiment Queue (steps 01–14) with explicit mode-exit and key-cycle rules, adds 1-tap jump buttons to proven Live and Faults & Self-Tests tabs, moves the Output State Check checklist into `#view-codes`, and collapses the legacy 33-command explorer and workflows into `#lab-explorer-archive`. ESP32 firmware remains verified v32 (`esp32dev_ble`); no firmware change.

## v2.3.0 — firmware v32 inspector and passive monitor (bench-verified install)

Android v2.3.0 / build 33 (in-place install over v2.2.2) and firmware v32 (`esp32dev_ble`) are bench-verified on 26 November 2026. This release adds gated 235E PID-map discovery and three bounded DMR windows, live IW1 status display, raw-byte DMR/PID-map inspection, zero-TX LISTEN_9600 and firmware-gated OBSERVE controls, conditional RESET_IDLE, and KOER Bit 14 / operator checklist improvements. Firmware v30/v31 compatibility remains. Isolated bench E2E verified BLE identity (`fw=32`, `profile=BLE`, `ble_auth=1`), `TX2_BENCH`, zero-TX `LISTEN_9600`, 2x Bluetooth off/on cycles, `REBOOT`, and retained IndexedDB recordings (`Console error count: 0`). Vehicle ECU response on the car for the new v32 profiles remains unverified until vehicle testing.
