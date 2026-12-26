# Hardware & Electrical Wiring Guide

This document details the **assembled ESP32 + MAX487 prototype** currently tested on the **1998 European Ford Escort Mk6 1.6 16v Zetec-E (`EEC-IV SME-105` / `97AB-12A650-KA`)**, alongside the unfabricated KiCad PCB R0/R1 concepts.

> [!CAUTION]
> **Electrical safety boundary:** ESP32 GPIOs are strictly **3.3 V** and are **not** 5 V tolerant. Always level-shift the 5 V `MAX487 RO` receive line, fit an external **10 kΩ pull-down resistor** on `DE`, and do **not** tap unfused OBD Pin 16 (`+12 V`) on a hand-wired prototype.

---

## 1. Active Vehicle Prototype — Bill of Materials

| Component | Exact Part / Spec Used | Role |
|---|---|---|
| **MCU Board** | ESP32 DevKit (`ESP32-D0WD-V3` rev 3.1, 4 MB Flash, CP2102 USB-UART) | Runs `sme105_usb_bridge` firmware `v40` (`esp32dev_ble`), microsecond DCL timing, BLE GATT NUS transport, USB console |
| **RS-485 Transceiver** | **MAX487** (5 V half-duplex differential transceiver with discrete `DE` & `/RE` pins) | Differential driver/receiver for Ford DCL bus (`9600 baud 8N2`). Auto-direction modules (e.g., `XY-K485`) are **not** suitable for active master TX |
| **Level Shifting (`RO`)** | **3 × 10 kΩ** resistors wired as a `10 kΩ / 20 kΩ` passive voltage divider | Drops MAX487 `5 V RO` output safely to **`3.33 V`** (`5 V × 20 / 30`) for `ESP32 GPIO16` (replaced the earlier BSS138 breakout; clean edges at 9600 baud) |
| **Fail-Safe Resistor** | **1 × 10 kΩ** external pull-down resistor (`DE` → `GND`) | Keeps `MAX487` driver physically disabled during power-up, reset, and brownout before firmware initializes (**4 × 10 kΩ resistors total** on the breadboard) |
| **Power Supply** | Regulated **5 V USB** (laptop USB or dedicated 5 V power bank / isolated regulator) | Powers ESP32 `VIN`/USB and MAX487 `5 V` rail; keeps prototype isolated from raw 12 V automotive transients |
| **Vehicle Connector** | 16-pin Ford OBD-style plug / shielded twisted-pair leads | Connects to DCL differential pair (**Pins 3 & 11**) and ground (**Pins 4/5**) |
| **Host Device** | Android smartphone (`Samsung Galaxy A52s`, `EscortScope 2.13.0`) | Connects over BLE (`SME105-DCL`), displays live telemetry/cluster, archives raw + CSV captures in IndexedDB |

---

## 2. Exact Wiring Diagram & Pinout

```mermaid
flowchart LR
    subgraph ESP["ESP32 DevKit (CP2102 · 3.3V Logic)"]
        G16["GPIO16 · UART1 RX"]
        G17["GPIO17 · UART2 TX\n(+ internal UART2 RX pad witness)"]
        G18["GPIO18 · DE Gate"]
        V5["5V (USB VIN)"]
        GND["GND"]
    end

    subgraph DIV["RO 5V → 3.33V Divider (3 × 10kΩ)"]
        R1["R1: 10 kΩ (RO → GPIO16)"]
        R23["R2 + R3: 10 kΩ + 10 kΩ = 20 kΩ\n(GPIO16 → GND)"]
    end

    subgraph M487["MAX487 Transceiver (5V)"]
        RO["RO (5V out)"]
        DI["DI (in)"]
        DE["DE (active HIGH)"]
        RE["/RE (active LOW)"]
        VCC["VCC (5V)"]
        A["A (DCL +)"]
        B["B (DCL −)"]
    end

    subgraph PD["Fail-Safe"]
        R10K["R4: 10 kΩ → GND"]
    end

    subgraph DLC["1998 Escort Mk6 DLC Connector"]
        P3["Pin 3 · DCL (+)"]
        P11["Pin 11 · DCL (−)"]
        P45["Pins 4 & 5 · GND"]
        P7["Pin 7 · K-Line (not connected)"]
        P16["Pin 16 · +12V (NOT tapped)"]
    end

    RO --> R1 --> G16
    G16 --- R23 --- GND
    G17 --> DI
    G18 --> DE
    DE --- R10K --- GND
    V5 --> VCC
    GND --- RE
    GND --- P45
    A <--> P3
    B <--> P11
```

### Firmware Signal Table (`sme105_usb_bridge.ino` v40)

| ESP32 Pin | Direction | Firmware Function | Electrical Connection |
|---|---|---|---|
| **GPIO16** | Input | `UART1 RX` — receives all DCL bus traffic (`RO`) | `MAX487 RO` → `10 kΩ` → `GPIO16`, with `20 kΩ` (`10 kΩ + 10 kΩ` in series) from `GPIO16` → `GND` (`5 V × 2/3 = 3.33 V`) |
| **GPIO17** | Output + Input Witness | `UART2 TX` drives DCL words; ESP32 GPIO matrix simultaneously routes `GPIO17` to `UART2 RX` to verify every transmitted byte (`TX_PAD`) | `GPIO17` → `MAX487 DI` (`MAX487` accepts 3.3 V logic HIGH directly, `V_IH ≥ 2.0 V`) |
| **GPIO18** | Output + Pad Witness | RMT-timed `DE` driver enable (pulses HIGH only during exact 2-byte word slots) | `GPIO18` → `MAX487 DE` + external **10 kΩ pull-down to GND** |
| **GND** | Reference | Common logic & signal ground | Tied to `MAX487 /RE` (always receive-enabled), `MAX487 GND`, `RO` divider bottom (`20 kΩ`), `DE` pull-down, and DLC Pins `4/5` |
| **5 V (`VIN`)** | Power Rail | Regulated 5 V from USB | `MAX487 VCC` (no `3.3 V` breadboard wire required after removing the BSS138 module) |
| **USB UART** | Host Service | `115200 8N1` serial console for firmware flashing (`0x10000` only) and `STATUS` diagnostics | On-board CP2102 USB bridge |

### 1998 Ford Escort Mk6 Diagnostic Connector Reference

| DLC Pin | Signal on Subject Vehicle | Prototype Connection |
|---|---|---|
| **Pin 3** | Ford DCL differential line (`+`) | Connected to `MAX487 A` (verify polarity with passive capture before TX) |
| **Pin 11** | Ford DCL differential line (`−`) | Connected to `MAX487 B` |
| **Pins 4 & 5** | Chassis / Signal Ground | Connected to prototype common `GND` |
| **Pin 7** | ISO-9141 K-Line (separate bus) | **Not connected** (requires a dedicated K-Line transceiver; MAX487 is unsuitable) |
| **Pin 16** | Unfused Battery `+12 V` | **Not tapped** on hand-wired prototype |

> **Termination note:** Do **not** blindly add a 120 Ω termination resistor across `A/B`; Ford's DCL bus already has ECU-side biasing/loading. Always validate passive RX before enabling any transmit profile.

---

## 3. Hardware Evolution & Future KiCad PCB Concepts

| Iteration | Status | Notes |
|---|---|---|
| Early passive adapters (`XY-K485`) | **Retired** | Auto-direction hardware cannot guarantee deterministic `DE` release |
| ESP32 DevKit + BSS138 + MAX487 | **Superseded** | Initial vehicle prototype (Nov–Dec 2026); BSS138 replaced by passive 3 × 10 kΩ divider on `RO` for simplicity and reliability |
| **ESP32 DevKit + 3 × 10 kΩ Divider + MAX487** | **Active & Vehicle-Tested** | Current breadboard build (`4 × 10 kΩ` total including `DE` pull-down; `fw=40`, 1.57M+ rows, `0` lost bytes) |
| [`hardware/pcb-r0/`](../hardware/pcb-r0/README.md) | Review-only concept (`115 × 75 mm`) | First KiCad exploration layout; not fabricated |
| [`hardware/pcb-r1/`](../hardware/pcb-r1/README.md) | Review-only concept (`95 × 60 mm`, 4-layer) | Compact future concept with provisional automotive protection (`LM5164-Q1` + `TPS62160` + `ESP32-WROOM-32UE`, `R13/R14/R15` DNP); **not fabricated or vehicle-qualified** |

See [Wiring Safety](wiring-safety.md), [MAX487 Quick Start](max487-quickstart.md), and [R1 Review Status](../hardware/pcb-r1/REVIEW_STATUS.md).
