# ESP32 Ford EEC-IV DCL Firmware

## Active Production Firmware

- **[`sme105_usb_bridge/`](sme105_usb_bridge/README.md)** — Active ESP32 bridge firmware (**`v40`**) supporting two PlatformIO build targets:
  - `esp32dev_ble` — **BLE GATT (NimBLE NUS)** active vehicle profile (`ALL` 29 ch @ 5.6 Hz, `SMART` 29 ch @ 20 Hz, `TX_PAD` witness, rearmable `fault=19`).
  - `esp32dev` — **Direct Wi-Fi SoftAP** (`10.77.13.1:8765`, WPA2 + authenticated TCP, 30 s retained-session resume).

### Build Commands

```bash
python3 -m platformio run -d firmware/sme105_usb_bridge -e esp32dev_ble
python3 -m platformio run -d firmware/sme105_usb_bridge -e esp32dev
```

## Wiring Summary

- **ESP32 `GPIO16` (`UART1 RX`)** ← `MAX487 RO` through **BSS138 5 V → 3.3 V** level shifter.
- **ESP32 `GPIO17` (`UART2 TX` + pad loopback)** → `MAX487 DI`.
- **ESP32 `GPIO18` (`DE`)** → `MAX487 DE` + external **10 kΩ pull-down to GND**.
- **`MAX487 /RE`** → tied to **GND** (always receive-enabled).
- **`MAX487 A / B`** → Ford Escort Mk6 DLC **Pins 3 & 11** (9600 baud, 8N2); **GND** → DLC **Pins 4/5**.

See [Hardware & Wiring Guide](../docs/HARDWARE_GUIDE.md) and [Wiring Safety](../docs/wiring-safety.md) for full electrical details.

## Historical / Test-Referenced Sketches

Other directories under `firmware/` (`bench_test`, `passive_binary`, `sme105_97ab_dcl_reader`, `sme105_dtc_*`, `sme105_field_console`, `sme105_rs485_four_slot_isolated`, `sme105_uart_edge_bench`) are preserved **solely for host regression test coverage** in `tests/`. Do not flash them onto the vehicle bridge; use `sme105_usb_bridge` only.
