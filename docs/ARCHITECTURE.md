# System Architecture

This document describes the current **`EscortScope 2.13.0` (Android)** + **ESP32 Bridge Firmware `v40`** architecture, transport boundaries, safety gates, and data lifecycle. See [Code Walkthrough](CODE_WALKTHROUGH.md) for file-level entry points.

## Layered Architecture

```mermaid
flowchart TB
    subgraph AndroidApp["Android Application · EscortScope 2.13.0 (app/)"]
        Views["Live Dashboard (ALL / SMART) · Instrument Cluster + Smart Shift\nConfirmed Flag Cards · Guided Switch Test · Faults · Engineering Lab"]
        Ctrl["controller.js + cart.js + session.js\nOperation Gate · CART 41H/21H Decoder · TX_PAD Provenance"]
        Store[("IndexedDB\neeciv-recordings (Raw + CSV chunks)\nsme105-diagnostics (Events & Warnings)")]
        Views <--> Ctrl
        Ctrl <--> Store
    end

    subgraph Native["Native Android Layer (android/)"]
        Plug["BLE GATT (Capacitor Bluetooth LE) — Active Vehicle Profile\nWifiBridgePlugin (WPA2 SoftAP + TCP :8765) — Separate Build"]
        Svc["BridgeConnectionService\nForeground Recording Protection · Reconnect & Lifecycle"]
        Plug <--> Svc
    end

    subgraph ESP32["ESP32 Bridge · Firmware v40 (firmware/sme105_usb_bridge/)"]
        Proto["Command Allowlist & Safety State Machine\nTX2_BENCH · ARM/READ Gates · Rearmable Fault 19 (RX_SILENCE)"]
        Ring["8,000-Event Raw Telemetry Ring\nRXB Compact Batching · 30 s Session Resume"]
        Maps["Fixed 45-Slot PID Maps\nlive_all_map.h (ALL: 29 ch, 16 @ 5.6 Hz)\ndash_map.h (SMART: 29 ch, N/VS @ 20 Hz)"]
        Proto <--> Ring
        Proto <--> Maps
    end

    subgraph Bus["Electrical Interface & Vehicle ECU"]
        HW["GPIO16 (RO via 3×10kΩ 5V→3.33V Divider) · GPIO17 (DI + Hardware Loopback Witness)\nGPIO18 (DE + 10kΩ Pull-Down) · MAX487 5V RS-485 (/RE→GND)"]
        ECU["1998 Ford Escort Mk6 · EEC-IV SME-105 (97AB-12A650-KA)\n9600 baud 8N2 · DCL Pins 3 & 11"]
        HW <--> ECU
    end

    Ctrl <--> Plug
    Plug <-->|"BLE NUS (Active) or Local TCP"| Proto
    Proto <--> HW
```

> `app/` is the canonical Android WebView UI bundled via Capacitor (`webDir: "app"`).

## Session & Capture Lifecycle

```mermaid
sequenceDiagram
    participant U as Operator
    participant A as EscortScope 2.13.0
    participant E as ESP32 Bridge (fw=40)
    participant P as EEC-IV SME-105

    U->>A: Connect (BLE or Wi-Fi)
    A->>E: AUTH → HELLO → PINS → STATUS
    E-->>A: fw=40 profile=BLE DE=LOW fault=0
    Note over E,P: Zero bus transmission on connect or boot

    U->>A: Select ALL or SMART → Start & save
    A->>A: Open IndexedDB capture + metadata
    A->>E: TX2_BENCH (once per boot)
    E-->>A: TX2_BENCH_END result=PASS
    A->>E: ARM_ALL / ARM_SMART
    E-->>A: EVENT read_armed valid_ms=15000
    A->>E: READ_ALL / READ_SMART
    E->>P: CART Mode 41H (45-slot map load) + GPIO17 TX_PAD witness
    E-->>A: TX_PAD (4/4 verified) + EVENT live_pid_map verified=45
    loop Every 22.5 ms frame (360 ms / 16-frame block)
        P-->>E: Mode 21H PID words
        E-->>A: RXB t_us=... seq_start=... data=... dt=...
        A->>A: Decode CART → Update Live Cards / Cluster / IndexedDB
    end
    U->>A: Stop (or Ignition OFF → fault=19 RX_SILENCE)
    E-->>A: END reason=15|19 DE=LOW ro_lost=0 uart_errors=0
    Note over A,E: fault=19 is safely rearmable via RESET_IDLE for next scan
```

## Live Modes & Refresh Budget (45 Slots / 360 ms)

Ford's CART protocol emits **16 frames × 22.5 ms = 360 ms** at 9600 baud. Frame `0` carries sync/control, leaving **45 assignable slots per block** (`125 readings/s`):

| Mode | Active Channels | Slot Allocation | Primary Use |
|---|---|---|---|
| **`ALL`** (`live_all_map.h`) | 29 (10 dead/auto channels removed in `v40`) | 16 key diagnostic PIDs × 2/block (`~180 ms` / `5.6 Hz`) + 13 slower PIDs × 1/block (`360 ms` / `2.8 Hz`) | Full diagnostics, O2/MAF/fuel analysis, Guided Switch Testing |
| **`SMART`** (`dash_map.h`) | 29 (same active set) | `N` & `VS` × 7/block (`~51 ms` / `~20 Hz`), `ITP` & `LOAD` × 3/block (`~120 ms` / `8.3 Hz`), 25 others × 1/block (`360 ms`) | Driving, Instrument Cluster, stabilized Smart Shift advisor |

## Derived Display Layer (Zero Raw Archive Mutation)

- **Confirmed Bit Cards (`app/js/confirmed-bits.js`):** Pure display descriptors (`Fuel pump`, `Canister purge`, `Power steering`, `Decel / Overrun`, `MAF fallback`, `IAT fallback`) derived live and in offline replay from `BITMAP_0`, `BITMAP_1`, and `FMEM_FLAGS` without modifying ECU requests or CSV/raw archives.
- **Smart Shift Stabilizer (`app/js/smart-shift.js`):** Combines `DSDRPM` rolling-idle neutral guard, EMA ratio smoothing, gear-ratio hysteresis, dwell gating, and RPM/speed deadbands so gear indicators remain rock-steady.
- **Guided Switch & Sensor Test (`app/js/switch-test.js`):** Stamps non-invasive `EVENT switch_test` markers into the raw archive and computes lossless bit/numeric window diffs across every sample in the capture window.

## Data Ownership & Trust Boundaries

| Layer | Owns | Does Not Guarantee |
|---|---|---|
| **ESP32 Firmware (`v40`)** | Microsecond timing, `DE` hardware gate, `GPIO17` pad witness, 8,000-event ring, sequence numbers | Vehicle wiring polarity or sensor calibration |
| **Native Android Layer** | BLE GATT / Wi-Fi SoftAP socket lifecycle, foreground service, secure Keystore credentials | Re-authorizing ECU transmit after disconnect |
| **JS Controller & IndexedDB** | Operator confirmation, CART decoding, provenance checks, durable raw/CSV chunks, JSON/ZIP exports | Completeness beyond finite ring/disconnect windows |
| **Python Tooling (`src/`, `scripts/`)** | Independent offline replay, C++ map-parity verification, bench CLI | Alternate mobile UI |

## Related Documentation

[Hardware & Wiring Guide](HARDWARE_GUIDE.md) · [Firmware v40 Reference](../firmware/sme105_usb_bridge/README.md) · [Code Walkthrough](CODE_WALKTHROUGH.md) · [Vehicle Findings](sme105-vehicle-audit-2026-11-27.md) · [Electrical Safety](wiring-safety.md)
