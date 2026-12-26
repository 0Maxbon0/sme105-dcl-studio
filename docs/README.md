# Documentation Index

Start here for the current **`EscortScope 2.13.0` (Android `versionCode 47`)** + **ESP32 BLE Firmware `v40`** platform.

## Core Guides

| Document | Contents |
|---|---|
| [Main README](../README.md) | Project overview, screenshots, architecture & wiring diagrams, firmware `v40` modes, and quick start |
| [Architecture](ARCHITECTURE.md) | Layered system design, session sequence diagram, CART 45-slot refresh budget, and trust boundaries |
| [Hardware & Wiring Guide](HARDWARE_GUIDE.md) | Assembled ESP32 + MAX487 + 3×10kΩ divider BOM, exact pin-to-pin wiring diagram, DLC pinout, and PCB R1 concept |
| [Firmware v40 Reference](../firmware/sme105_usb_bridge/README.md) | ESP32 bridge protocol, BLE/Wi-Fi profiles, `ALL` (29 ch · 5.6 Hz) & `SMART` (20 Hz) maps, safety gates |
| [Code Walkthrough](CODE_WALKTHROUGH.md) | JavaScript, native Android, C++ firmware, and Python module map |
| [Developer Setup](DEVELOPER_SETUP.md) | Local build, test, Capacitor sync, and PlatformIO instructions |
| [Wiring Safety](wiring-safety.md) | Electrical isolation, DE pull-down, and bench-before-vehicle safety rules |
| [Branding & Release Notes](BRANDING_RELEASE.md) | EscortScope / Basita identity, asset provenance, and Android continuity |

## Vehicle Research & Evidence Reports

| Document | Scope |
|---|---|
| [255-PID Discovery & 10-bit A/D RAM Map (26 Nov 2026)](sme105-pid-scan-and-ad-map-2026-11-26.md) | Complete `0x01..0xFF` sweep (73 non-zero, 2 dynamic extras `0x1C` & `0x2C`) and `DMR_RAM1` correlation |
| [Vehicle Audit & Hanging-Idle Analysis (27 Nov 2026)](sme105-vehicle-audit-2026-11-27.md) | 1.6M-row archive audit, hanging-idle trace, `IEGO1` / `DTC 172` oxygen findings, workshop test plan |
| [Field Investigation (3 Dec 2026)](sme105-phone-investigation-2026-12-03.md) | Handset latency, BLE recovery, and unlabeled bit follow-up |
| [Instrument Cluster & Smart Shift Notes](escortscope-2.6.0-instruments.md) | Instrument cluster UI, background session handling, and shift advisor design |
| [DCL Command Discovery (7 Nov 2026)](SME105-DCL-command-discovery-2026-11-07.md) | Candidate DCL opcodes, mode framing, and parity rules |
| [Protocol Notes](protocol-notes.md) & [References](REFERENCES.md) | Ford `LHBH1` citations, community DCL references, and scaling sources |

## Supporting Technical Docs

- [Engineering Brief](ENGINEERING_BRIEF.md)
- [Implementation Status](implementation-status.md)
- [Direct Wi-Fi Architecture & Setup](wifi_bridge_architecture_and_setup.md)
- [Wi-Fi / BLE Stability & RF Report](wifi_ble_stability_and_rf_report.md)
- [Android App Notes](../app/README.md)
- [KiCad PCB Workspace](../hardware/README.md) *(review-only concepts, not fabricated)*
