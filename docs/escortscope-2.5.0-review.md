# EscortScope 2.5.0 • build 39 • ESP32 v36
19 December 2026 · Local debug candidate for SME-105, 97AB-12A650-KA, KALE

## Release boundaries

One Android release combines reliability and discovery. BLE and Wi-Fi are alternative builds of the same firmware. No installation, ECU operation, bus timing change, new ECU request, or map write is part of this review. The previous local working tree includes uncommitted 2.3.5 and v35 work. The remote main branch alone does not reproduce this release.

## Review on the phone

In History, open Analysis & Reverse Engineering, select a recording, and expand Smart Discovery. Optionally choose a second recording in Comparison, or enable analysis of all eligible local recordings. Review offline while parked. The analysis can be stopped and has no control path to the vehicle.

- Idle and Fuel are analysis filters over the existing recordings. They do not increase the ECU polling rate. RAM map highlights varying addresses. Selecting a cell opens the source ranges. LE16 is a little-endian reconstruction from the same complete block.
- A scan needs an observed load mode, a complete 16-frame response, the expected slot count and valid data-word parity. This establishes a candidate assignment, not an independently verified sensor identity. Use the original transcript for protocol review.
- Historical Live analysis uses stored CSV. Older decoding decisions are preserved. Manual completion never increases evidence strength. Invalid or incomplete runs may contribute ranges but not correlations. Failed, blocked and simulated sessions are excluded.
- Candidate correlations use the latest prior raw reading within 550 ms or a shared scan block, at least 12 pairs and absolute Pearson r of at least 0.70. The two strongest per signal per recording are retained. Repeated observations are not independent calibration evidence. Bit counts use adjacent polls up to 1.5 seconds apart. No switch function is assigned automatically.
- Arrival spread is the range of receive time minus relative wire time over up to 48 recent samples. It is sensitive to buffering, scheduling and clock drift. It is not absolute latency.
- v36 batches retained bytes in RXB lines of up to 16, keeping the 24-byte replay work budget per service call. An ordered completion event separates recovered bytes from new readings. Firmware v35 and older offer only the resume sequence watermark. Gaps discard pending partial words. This does not make the finite buffer lossless.

## Evidence and checks

- Android APK signature verified, 46 packaged UI files matched. App JVM tests 9 passed. The wider offline Gradle task for third-party Capacitor tests lacked cached JSON and Mockito dependencies.
- JavaScript 390 passed, 9 skipped. Python 336 passed, 2 skipped. Skipped checks are not passes. Both PlatformIO environments compiled. No physical BLE throughput or automotive qualification is claimed.
- November 26 archive replay used six targeted scans with 150 complete blocks and 7,800 channel values. Only 1C (650–692) and 2C (1984–2032) varied. With load evidence withheld, no channels were assigned. Five sweep recordings produced 6,375 values over 255 indices. RAM windows 1–3 yielded 60 byte addresses each in accepted blocks.
- A fresh local Chrome profile rendered six targeted scans and RAM1 using temporary recording metadata. The test exercised channel search, a 60-cell map and widths 320, 360 and 412 CSS pixels. This tests presentation, not the phone database, radio or vehicle.

## J3 feasibility

The current MAX487 link is a differential serial diagnostic interface. J3 exposes a processor memory bus. A software update cannot provide the missing physical interface. Existing captured RAM windows and requests to load diagnostic sampling maps do not prove ECU calibration write support. The OTA firmware belongs to the bridge.

For this specific box the presence and accessibility of J3 must be physically confirmed. The public references reviewed did not establish a matching KALE strategy definition. Neither a different European Zetec ECU nor a similar part number is sufficient. No purchase is recommended on this evidence.

A compatible reader could preserve the stock binary if the interface is confirmed. An emulator or programmed module is a separate option for running a substitute calibration. Neither establishes a way to reflash the internal ROM through DCL. The minimum evidence before a calibration project is an exact label and board match, reproducible stock reads, a verified strategy and definition, independent recovery provisions and a separate decision to proceed. No generic live editor is exposed.

### References

- [EEC-IV technical notes, J3 memory bus](https://www.stealth316.com/misc/eec-iv_mcu_tech_notes.pdf)
- [Moates hardware and software compatibility](https://shop.moates.net/pages/ford-information-we-need-to-help-you)
- [Stock binary readers](https://shop.moates.net/pages/burn1-f2a-f2e-reading-ford-ecms)
- [Definitions, chip modules and emulators](https://shop.moates.net/pages/ford-overview-read-me)
- [Box code cross-reference](https://shop.moates.net/pages/ford-box-code-strategy-vehicle-cross-reference)
- [Supported strategies](https://shop.moates.net/pages/ford-strategies-supported)
- [T.I. Performance public definition list](https://www.tiperformance.com.au/library/tuning-files/)

## Build digests

| Artifact | SHA-256 |
| --- | --- |
| Android debug | 885b588028c8031969bb53a729dab0c84a482f7c59e772948d5a7ea48ec4680a |
| ESP32 BLE application | ad5ac22a44587ee20435a8e38e2857dec7f86c60c68cea8a659f0d29da9afbec |
| ESP32 Wi-Fi application | 0bfcd1a6540279c04475c00ddfe903a0d8b1f49c5f83a3b7eb656bda63108c51 |
