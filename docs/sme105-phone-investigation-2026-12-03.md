# EscortScope field investigation, 3 December 2026

The Galaxy A52s was running EscortScope 2.3.3 (build 36). Its latest recorded event was on 29 November at 20:55:19 UTC. A read-only USB export of the app's IndexedDB files contained 205 recordings, 111 diagnostic runs, 16,144 events and 1,767,328 sample journal entries. Those counts include historical work. The private snapshot and its checksum are in the workspace field-evidence directory. The same directory contains the offline analysis scripts, benchmark outputs and test results in `offline-review.tar.gz`. The phone was idle during the export. All times below are UTC.

## What happened on the phone

| Nov 29 start | Saved ALL readings | What the recording and event journal show |
| --- | ---: | --- |
| 17:17:22 | 39,606 | Valid stream, 318 seconds |
| 17:35:03 and 17:35:12 | 0 each | Bridge reported one lifetime transport loss. Both attempts stopped at the existing pre-read check. |
| 17:35:31 | 2,180 | BLE disconnected at 17:35:52. The operator tapped Connect at 17:36:09. The session expired at 17:36:22. |
| 17:37:38 and 17:37:45 | 0 each | Bridge ended the ECU handshake with reason 4, HSK_ACK. |
| 17:38:03 | 61,376 | Valid stream, 492 seconds |
| 20:44:05 | 79,835 | BLE disconnected at 20:54:48. The recording expired at 20:55:19 without a bridge END. |

The app also logged an Android GATT status 133 during recovery at 17:28:15 and two service-discovery failures at 17:36:32 and 17:37:07. Both interrupted recordings were labeled as Wi-Fi expirations. Raw bridge status identifies the BLE profile, firmware 34. The records distinguish failures while establishing Bluetooth, checking the bridge before a read, and waiting for the ECU handshake acknowledgement. The physical cause remains open.

For each capture with RPM readings, we subtracted ECU-relative milliseconds from the phone's received timestamp, then subtracted that run's minimum offset. The 95th-percentile variation was 86 ms, 64 ms, 95 ms and **1,124 ms** respectively in chronological order. The final run had 5,322 RPM samples and a maximum variation of 2,094 ms. This measure includes clock-rate differences, transport buffering and app scheduling. The capture lacks synchronized clocks and display timestamps. Absolute sensor-to-screen delay remains unmeasured.

## Vehicle findings since the November 27 audit

The handset added four November 26 passive LISTEN_9600 records with zero saved PID samples, seven November 27 attempts and eight November 29 attempts to the earlier 186-recording inventory. Three valid November 27 recordings replayed to 37,155, 49,229 and 141,754 PID rows. One partial recording replayed to 13,503 rows. Two attempts had no read session. One incomplete capture hit the diagnostic journal's 4,096-write backlog limit and its transcript contains reversed RX timestamps, so it is excluded from the calculations below. On November 29 the four captures with data replayed to exactly their saved sample counts, including both interrupted drives.

- The earlier warm hanging-idle event remains the strongest witness. Applying the same rolling 0.55-second freshness window, temperature, speed, throttle and target-RPM criteria found no additional sustained event of at least three seconds in the three valid November 27 runs or the four replayable November 29 data runs. Gear and clutch state for these later runs are unknown.
- At coolant temperature of at least 80°C and engine speed above 500 rpm, the November 27 valid recordings produced 1,891 oxygen-channel readings at 1019–1023 raw counts. The November 29 17:38 valid recording added 171 at 1019–1023. The 20:44 incomplete recording added 188 at 1020–1022 before the disconnect. The digital reading stayed near its upper limit. The archive contains no simultaneous sensor-pin waveform or exhaust-gas measurement to establish the cause.

[Earlier audit, screening method and workshop measurements](sme105-vehicle-audit-2026-11-27.md)

## EscortScope 2.3.4 candidate (Android build 37)

Startup now shares the recording list and event journal between history views. The dashboard opens as soon as the controls and recovery state are ready. The recording picker can finish reading older CSVs in the background. During live capture the app skips updates to the hidden Lab view, saves the active recording ID when it changes, and checkpoints recovery progress once per second. Changes of capture identity or operator Stop are saved immediately, as is a checkpoint when leaving the foreground. The durable archive still determines the replay sequence after a restart.

Android Bluetooth now checks whether native connection setup already found the bridge's writable RX and notifying TX characteristics. An incomplete service table still goes through explicit discovery. A Connect tap during the retained-session recovery window asks the existing transport to reconnect. A successful recovery uses the session's existing identifiers. The archive now names Bluetooth correctly when that recovery expires. The bridge's lifetime-counter checks and ECU handshake criteria still apply.

| Offline check using the phone database | 2.3.3 | 2.3.4 |
| --- | ---: | ---: |
| Median time to dashboard, three desktop Chromium launches at a phone-sized viewport | 5.08 s | 0.41 s |
| Full journal / capture-store reads before dashboard appeared | 8 / 6 | 1 / 1 |
| Median time until all 43 reviewable recordings appeared | 5.09 s | 4.33 s |
| Decoded samples in the 17:35:31 transcript replay | 2,180 | 2,180 |
| Synchronous active-recording and recovery writes during that replay | 2,102 | 4 |

The launch timer ran from navigation start until the startup screen was hidden. Both versions used the same private browser copy of the handset history. The streaming comparison fed the same recorded RX batches to the decoder, audited each batch and rendered after every 25 batches. Counts are deterministic for decoded readings. Checkpoint counts depend on replay speed. This exercises app processing and storage. Bluetooth radio performance, Android cold-launch time and physical screen latency still require a handset run. The November 27 journal-overflow condition also remains to be verified in the field.

The debug APK has the same application ID and signing certificate as the phone's installed build 36. All 41 app JavaScript modules, the service worker and the HTML entry point were compared byte-for-byte with the APK. Its SHA-256 is `4cf0853f0f15394aebdba7624923fc5ec9c2741d61c678fa866d14bda9e96cf7`. The original field database tar has SHA-256 `3acbe91e177af51642ea957bf0007232eb8a0a31d5d9e1c986497aff314da5f3`.

All 391 JavaScript tests and all 338 Python tests passed, including the private November 6 and 8 field-evidence cases. The APK was built locally. The owner selected build only.

## Firmware and unlabeled data follow-up

**December 4 review of bridge firmware v34.** In November 29 attempts 5 and 6, the bridge logged all eleven bytes matching its local identification echo, then ended with reason 4. Neither transcript contains the expected trailing 0x01. Both attempts used the same bridge boot ID. In attempts 1, 4, 7 and 8, the bridge logged the eleventh echo byte and then 0x01 five milliseconds later on its own processing clock. All four entered the live stream. Attempt 7 used a different bridge boot ID from 5 and 6. The two pre-read refusals produced no handshake comparison.

The v34 ACK_WAIT branch combines a deadline, serial errors and invalid replies under reason 4. Its separate handshake error counter is distinct from the capture UART errors in END. These transcripts narrow the failure to an incomplete recorded acknowledgement. They cannot distinguish a missing ECU response, a lost byte or a handshake serial error. A diagnostic-only firmware change could record the exit branch, ACK byte count, elapsed time and handshake error count. Changing the accept criterion has no support in these captures. [Bridge ACK handling](../firmware/sme105_usb_bridge/sme105_usb_bridge.ino)

**Unlabeled switch evidence.** The valid 17:38:03 UTC ALL recording on November 29 contained BITMAP_1 = 0x032 at 19.559 and 19.919 seconds. The prior audit found one sample on November 9. The new two samples are adjacent polls in one episode. ECU-reported speed was zero, raw throttle was 179, coolant was 55.6°C and RPM rose from 1352 to 1588. Across all 4,067 November 29 BITMAP_1 samples, bit 0 stayed clear. INDS read 1023 on all 4,067 polls of that separate channel. There is no synchronized clutch, gear or A/C input marker to name the bits.

**Failure-management bit 1.** In the valid November 27 15:15 Cairo run, FMEM_FLAGS changed 0x00→0x02 at 289.8 s with ECT 82.2°C. At 348.8 s it cleared for one poll and returned at 349.2 s with ECT 85.6°C on both polls. The other valid warm run first set it at 914.0 s and 90°C. In the November 29 recordings, all 359 FMEM_FLAGS samples with fresh ECT at least 80°C and RPM above 500 were zero. This weakens the earlier suggestion of a simple warm-temperature latch. The flag's fault meaning is still unknown. Temperature and RPM comparisons used the latest preceding sample within 0.55 s.

[Hidden PID and RAM results, including full distributions and key-on controls](sme105-pid-scan-and-ad-map-2026-11-26.md#december-4-follow-up-on-unlabeled-channels)
