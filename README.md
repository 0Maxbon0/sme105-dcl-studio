# EscortScope — Ford Escort EEC-IV Diagnostics by Basita

[![Source tests](https://github.com/0Maxbon0/sme105-dcl-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/0Maxbon0/sme105-dcl-studio/actions/workflows/ci.yml)

**An independent Android + ESP32 diagnostic and telemetry platform for the 1998 European Ford Escort Mk6 1.6 16v Zetec-E (`EEC-IV SME-105` / `97AB-12A650-KA`, iB5 5-speed manual) over Ford's proprietary DCL (Data Communications Link) bus.**

**Current verified release:** Android **`EscortScope 2.13.0`** (`versionCode 47`) · ESP32 BLE Firmware **`v40`** (`esp32dev_ble`)

[Architecture](docs/ARCHITECTURE.md) · [Hardware & Wiring](docs/HARDWARE_GUIDE.md) · [Firmware v40](firmware/sme105_usb_bridge/README.md) · [Code Walkthrough](docs/CODE_WALKTHROUGH.md) · [Vehicle Findings](docs/sme105-vehicle-audit-2026-11-27.md) · [Docs Index](docs/README.md)

> [!IMPORTANT]
> **Independent engineering project — not a certified diagnostic tool.** Do not operate the app while driving. This project is independently developed and **is not affiliated with, endorsed by, or supported by Ford Motor Company**.

---

## Application Preview (`EscortScope 2.13.0`)

<p align="center">
  <img src="artifacts/screenshots/escortscope-cluster-landscape.png" width="760" alt="EscortScope 2.13.0 Instrument Cluster with Smart Shift in landscape mode">
</p>
<p align="center"><sub><b>Instrument Cluster + Smart Shift</b> — live tachometer, speedometer, gear estimator with rolling-idle neutral guard, shift bar, coolant, supply voltage, and engine load</sub></p>

<table>
  <tr>
    <td align="center"><img src="artifacts/screenshots/escortscope-live-dashboard.png" width="230" alt="EscortScope 2.13.0 Live diagnostics mode selector (ALL 5.6 Hz vs SMART 20 Hz) and saved recordings"></td>
    <td align="center"><img src="artifacts/screenshots/escortscope-confirmed-flags.png" width="230" alt="EscortScope 2.13.0 confirmed SME-105 bit-flag cards"></td>
    <td align="center"><img src="artifacts/screenshots/escortscope-faults.png" width="230" alt="EscortScope 2.13.0 Faults and Self-Tests view"></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Live Modes</b><br>ALL (29 ch · 5.6 Hz) &amp; SMART (20 Hz)</sub></td>
    <td align="center"><sub><b>Confirmed Flag Cards</b><br>Fuel Pump, CANP, PSP, Decel, FMEM</sub></td>
    <td align="center"><sub><b>Faults &amp; Self-Tests</b><br>0E / A4 Stored Codes, KOEO, KOER</sub></td>
  </tr>
</table>

---

## System Architecture

```mermaid
flowchart LR
    subgraph Phone["Android Phone (EscortScope 2.13.0 · Capacitor)"]
        UI["WebView UI & Instrument Cluster\nALL (5.6 Hz) · SMART (20 Hz)\nConfirmed Flag Cards · Switch Test"]
        DB[("IndexedDB Archive\nRaw RX/RXB + CSV Chunks\nDiagnostic Journal")]
        TR["Native Transport\nBLE (NimBLE NUS — Active)\nor Direct Wi-Fi SoftAP"]
        UI <--> DB
        UI <--> TR
    end

    subgraph Bridge["ESP32 Bridge (Firmware v40 · CP2102 DevKit)"]
        FW["sme105_usb_bridge.ino\n8,000-event Telemetry Ring\n30 s Session Resume · TX_PAD Witness\nRearmable Fault 19 (RX_SILENCE)"]
        UART["UART1 RX (GPIO16)\nUART2 TX + Pad Loopback (GPIO17)\nDE Hardware Gate (GPIO18 + 10kΩ PD)"]
        FW <--> UART
    end

    subgraph Interface["Electrical Interface (5V RS-485)"]
        DIV["3 × 10kΩ Voltage Divider\n10kΩ top / 20kΩ (10k+10k) to GND\n5V RO → 3.33V GPIO16"]
        MAX["MAX487 Transceiver (5V)\n/RE tied to GND\nDE ← GPIO18 · DI ← GPIO17"]
        UART <--> DIV
        DIV <--> MAX
    end

    subgraph Car["1998 Ford Escort Mk6 1.6 16v Zetec-E"]
        ECU["EEC-IV SME-105 PCM\n97AB-12A650-KA (Intel 8061)\nDCL Pins 3 & 11 · 9600 baud 8N2\nCART Mode 41H → 21H"]
        MAX <-->|"Differential A / B\n(Half-Duplex)"| ECU
    end

    TR <-->|"BLE GATT NUS (Active)\nor WPA2 SoftAP 10.77.13.1:8765"| FW
```

---

## Hardware & Wiring (Assembled Vehicle Prototype)

The active vehicle-tested bridge is a compact hand-wired interface built from standard off-the-shelf modules (separate from the unfabricated KiCad PCB R0/R1 concepts in [`hardware/`](hardware/)):

### Bill of Materials (Active Prototype)

| # | Component | Purpose / Specification |
|---|---|---|
| 1 | **ESP32 DevKit** (`ESP32-D0WD-V3`, CP2102 USB-UART, 4 MB Flash) | Runs firmware `v40` (`esp32dev_ble`), microsecond DCL timing, CART frame framing, BLE GATT NUS transport, and USB provisioning |
| 2 | **MAX487** 5 V RS-485 Half-Duplex Transceiver breakout | Interfaces ESP32 UART with Ford's differential DCL bus (manual `DE` / `/RE` control — **never** use auto-direction XY-K485 for active master TX) |
| 3 | **3 × 10 kΩ Resistors** (`10 kΩ` / `20 kΩ` voltage divider) | Passive `5 V → 3.33 V` level shifter (`10 kΩ` series from `RO` to `GPIO16`, two `10 kΩ` in series = `20 kΩ` from `GPIO16` to `GND`; replaced earlier BSS138 module) |
| 4 | **1 × 10 kΩ External Pull-Down Resistor** on `DE` | Guarantees `MAX487 DE = LOW` (receive-only) during power-up, brownout, and ESP32 reset before firmware boots (**4 × 10 kΩ total** on the breadboard) |
| 5 | **5 V Regulated USB Power** (separate USB supply / phone power bank) | Powers ESP32 (`VIN`/`USB`) and MAX487 (`5 V`) without tapping unfused vehicle battery pin 16 |
| 6 | **16-pin Ford OBD-style Diagnostic Connector / Test Leads** | Connects to Ford DCL differential pair (**Pins 3 & 11**) and Signal Ground (**Pins 4/5**) |

### Exact Pin-to-Pin Wiring Map

```mermaid
flowchart LR
    subgraph ESP["ESP32 DevKit (3.3V Logic)"]
        G16["GPIO16 (UART1 RX)"]
        G17["GPIO17 (UART2 TX + Pad Witness)"]
        G18["GPIO18 (DE Control)"]
        V5["5V / VIN"]
        EGND["GND"]
    end

    subgraph DIVIDER["RO Voltage Divider (3 × 10kΩ)"]
        RTOP["10kΩ (RO → GPIO16)"]
        RBOT["10kΩ + 10kΩ = 20kΩ (GPIO16 → GND)"]
    end

    subgraph M487["MAX487 (5V RS-485)"]
        RO["RO (5V out)"]
        DI["DI (3.3V-compat in)"]
        DE["DE + 10kΩ → GND"]
        RE["/RE → GND (always RX)"]
        AB["A / B (DCL Bus)"]
    end

    subgraph DLC["Ford Escort Mk6 DLC"]
        P3["Pin 3 · DCL (+)"]
        P11["Pin 11 · DCL (−)"]
        P45["Pin 4/5 · GND"]
        P7["Pin 7 · K-Line (unused)"]
        P16["Pin 16 · +12V (NOT tapped)"]
    end

    RO --> RTOP --> G16
    G16 --- RBOT --- EGND
    G17 --> DI
    G18 --> DE
    V5 --> M487
    EGND --- RE
    EGND --- P45
    AB <--> P3
    AB <--> P11
```

| ESP32 Pin | Signal | Connects To | Electrical Notes |
|---|---|---|---|
| **GPIO16** | `UART1 RX` | `MAX487 RO` via **3 × 10 kΩ divider** (`10 kΩ` top / `20 kΩ` bottom → `3.33 V`) | Never wire 5 V `RO` directly to ESP32 GPIO |
| **GPIO17** | `UART2 TX` + `UART2 RX` (internal matrix loopback) | `MAX487 DI` | Hardware pad witness verifies every transmitted DCL word (`TX_PAD`) |
| **GPIO18** | Driver Enable (`DE`) | `MAX487 DE` + **10 kΩ pull-down to GND** | Held `LOW` at idle/reset; RMT-timed transmit window only |
| **GND** | Common Reference | `MAX487 /RE`, `MAX487 GND`, divider bottom (`20 kΩ`), `DE` pull-down, DLC Pins 4/5 | `/RE` tied LOW so receiver listens continuously (echo + ECU replies) |
| **5 V (`VIN`)** | Supply Rail | `MAX487 VCC` (5 V) | Powered via regulated USB 5 V (no `3.3 V` breadboard wire needed; Pin 16 battery is **not** tapped) |

See [full Hardware & Wiring Guide](docs/HARDWARE_GUIDE.md), [Wiring Safety](docs/wiring-safety.md), and the future [KiCad PCB R1 Concept](hardware/pcb-r1/README.md) (unfabricated review-only layout):

![Compact KiCad R1 board top-view concept — not fabricated or qualified](hardware/pcb-r1/previews/r1-board-top.svg)

---

## Firmware `v40` & DCL Frame Architecture

Ford's EEC-IV CART (`DIAGMODE 41H → 21H`) runs at **9600 baud (8N2)** in fixed **16-frame blocks** (`22.5 ms/frame` → **`360 ms/block`**). Frame `0` is reserved for protocol control, leaving **15 frames × 3 slots = 45 assignable PID words per 360 ms** (**125 readings/second** total bus budget).

Firmware **`v40`** (`esp32dev_ble` for BLE, `esp32dev` for Wi-Fi SoftAP) removes the 10 proven dead/automatic-gearbox channels (`BCSDC`, `EGRDC`, `ETVOCM`, `GR_CM`, `INDS`, `ITOT`, `MAP`, `MAP_FREQ`, `PDL`, `TV_PRES`) and exposes **two clean fixed-map live modes** with zero mid-session reload gaps:

| Live Mode | Channels | Refresh Strategy (45 slots / 360 ms block) | Best For |
|---|---|---|---|
| **`ALL · 29 (5.6 Hz)`** | **29 active** | **16 key diagnostic sensors × 2/block (~180 ms / 5.6 Hz):** `N`, `VS`, `ITP`, `LOAD`, `MAF`, `IEGO1`, `FUELPW1`, `ISCDTY`, `SAFTOT`, `LAMBSE1`, `VBAT`, `DSDRPM`, `APT`, `BITMAP_0`, `BITMAP_1`, `FMEM_FLAGS` · **13 slower sensors × 1/block (360 ms / 2.8 Hz):** `ECT`, `ACT`, `IECT`, `IACT`, `BP`, `KAMRF1`, `RATCH`, `ATMR1`, `VSBAR`, `FMEM_FLAG2`, `IEGR`, `IOCC`, `IVCAL` | Balanced full diagnostics, fuel/O2/idle troubleshooting, Guided Switch Testing |
| **`SMART · 20 Hz`** | **29 active** | **`N` (RPM) & `VS` (Speed) × 7/block (~51 ms / ~20 Hz)** · **`ITP` & `LOAD` × 3/block (~120 ms / 8.3 Hz)** · **25 remaining sensors × 1/block (360 ms / 2.8 Hz)** | Live Instrument Cluster, stabilized Smart Shift gear advisor, road logging |

### Firmware `v40` Safety & Reliability Guarantees

- **Zero auto-TX on boot/connect/reconnect:** `DE` stays `LOW` until operator arms an explicit named command (`TX2_BENCH` → `ARM_<MODE>` → `READ_<MODE>`).
- **Hardware `TX_PAD` loopback witness (`evidence=2`):** Every transmitted word is verified directly off the physical `GPIO17` pad via UART2 RX; any mismatch latches `PAD_MISMATCH` immediately.
- **Seamless consecutive scans (`v39+`):** `RX_SILENCE` (`fault=19`, e.g., when turning off ignition) is safely rearmable via `RESET_IDLE` without unplugging the ESP32; idle TCP drops no longer poison `transport_lost`; live inline **Reboot bridge** control is available when needed.
- **8,000-event ring buffer & 30 s retained-session resume:** Compact `RXB` batching with monotonic sequence numbers (`seq_start`), duplicate suppression, and exact loss accounting.

---

## Verified SME-105 Vehicle Findings (`97AB-12A650-KA`)

Across **1.57M+ historical vehicle rows**, a full **`0x01..0xFF` 255-PID sweep**, **`DMR_RAM1` 10-bit A/D dumps**, and **timestamped Guided Switch Tests**, EscortScope `2.13.0` promotes **6 verified bit flags** to first-class pinnable dashboard cards with `0/1` timeline charts:

| Live Card | Source Bit | Observed States | Vehicle Verification |
|---|---|---|---|
| **Fuel pump** | `BITMAP_0` bit 7 (`0x080`) | `OFF` / `ON` | Proven on every crank: `0x800` KOEO → `0x880` running ([LHBH1](docs/REFERENCES.md) `FPM`) |
| **Canister purge** | `BITMAP_0` bit 10 (`0x400`) | `OFF` / `ACTIVE` | Matches Ford `CANP_COM4` logic (`ATMR1`, `ECT >= 43°C`, `MAF >= 384`, `APT = 0`) |
| **Power steering** | `BITMAP_1` bit 1 (`0x002`) | `IDLE` / `ACTIVE` | Stationary steering lock triggers `0x012` + immediate `ISCDTY` jump (`41% → 54%`) |
| **Decel / Overrun** | `BITMAP_1` bit 5 (`0x020`) | `OFF` / `ACTIVE` | **98.1%+ match across 36,511 samples**: closed throttle (`APT = -1`) & `N >= ~1300 RPM` (clears `< 1250 RPM` or tip-in) |
| **MAF fallback** | `FMEM_FLAGS` bit 3 (`0x08`) | `OK` / `FAULT` | Proven via physical MAF disconnect (`MAF = 23` → bit 3 set; reconnect → clear) |
| **IAT fallback** | `FMEM_FLAGS` bit 5 (`0x20`) | `OK` / `FAULT` | Proven via physical IAT disconnect (`IACT = 948`, `ACT` snaps to `17.8°C` fallback) |

**Additional confirmed findings on this vehicle:**
- **`BITMAP_0` bit 9 (`0x200`):** Not the radiator fan (`0` across 1,456 samples at `93.3–96.7°C`); triggers for exactly **4.0 s (11 polls)** whenever warm `N >= 3500 RPM`.
- **`INDS` (`0x2F`) & `BITMAP_0` bit 6:** Static `1023` / `0` across 45,535+ samples and timed clutch/brake/gear tests — no clutch, brake, or neutral switch wired to the PCM.
- **Full `0x01..0xFF` sweep:** 50 of 52 extra non-zero PIDs are static constants; only `0x1C` (`0x0116..0x0117`) and `0x2C` are dynamic ([full scan report](docs/sme105-pid-scan-and-ad-map-2026-11-26.md)).

---

## Quick Start (Build & Test Without a Vehicle)

### Requirements

- **Node.js 22+** and npm
- **Python 3.12+**
- Optional: **JDK 21 + Android SDK** (APK builds), **PlatformIO** (ESP32 firmware builds)

```bash
git clone https://github.com/0Maxbon0/sme105-dcl-studio.git
cd sme105-dcl-studio

# 1. Run JS test suite (424+ tests)
npm ci
npm test

# 2. Run Python test suite (341+ tests, including native C++ map-parity proof)
python3 -m pip install -e .
PYTHONPATH=src python3 -m unittest discover -s tests

# 3. Compile ESP32 firmware profiles (compile-only, no flash)
python3 -m platformio run -d firmware/sme105_usb_bridge -e esp32dev_ble
python3 -m platformio run -d firmware/sme105_usb_bridge -e esp32dev

# 4. Sync Capacitor & build Android debug APK
npm run android:sync
cd android && ./gradlew :app:testDebugUnitTest :app:assembleDebug
```

> **Flash note (ESP32):** Always flash **only the app partition (`0x10000`)** so stored NVS credentials/pairing stay intact. On Android, install in-place with `adb install -r` to preserve all IndexedDB vehicle recordings.

---

## Repository Guide

| Path | Purpose |
|---|---|
| [`app/`](app/) | EscortScope web/Capacitor application (`index.html`, `js/`, `styles.css`, `cluster.css`, `sw.js`, unit tests) |
| [`android/`](android/) | Native Android Capacitor shell, BLE/Wi-Fi transport plugins, foreground service, Gradle tests |
| [`firmware/sme105_usb_bridge/`](firmware/sme105_usb_bridge/) | Active ESP32 bridge firmware (`v40`, BLE & Wi-Fi profiles, `live_all_map.h`, `dash_map.h`, `replay_batch.h`) |
| [`src/ford_dcl/`](src/ford_dcl/) & [`scripts/`](scripts/) | Python offline DCL/DMR decoders, capture tools, and host verification utilities |
| [`tests/`](tests/) & [`app/tests/`](app/tests/) | 765+ automated JS, Python, and C++ parity tests |
| [`docs/`](docs/) | Architecture, hardware/wiring guide, protocol research, and dated vehicle audit reports |
| [`hardware/`](hardware/) | Future review-only KiCad PCB R0/R1 concepts (not fabricated) |
| [`artifacts/screenshots/`](artifacts/screenshots/) | Current EscortScope `2.13.0` UI previews |
| [`captures/`](captures/) | Preserved reference binary/text captures used by regression tests |

---

## Research Integrity, Security & License

- Findings distinguish **Observed** (vehicle-captured evidence), **Reference** (Ford `LHBH1` / community docs), **Inferred**, and **Unknown**.
- No secrets, Wi-Fi passphrases, tokens, BLE PINs, or personal phone backups are stored in Git. See [SECURITY.md](SECURITY.md) and [CONTRIBUTING.md](CONTRIBUTING.md).
- **License:** Publicly viewable repository; no open-source license has been granted yet.
