# SME-105 Full 255-PID Discovery & 10-bit 8061 A/D RAM Map (26 November 2026)

On-vehicle Stage 1 + Stage 2 captures collected on 1998 Ford Escort SME-105 (`97AB-12A650-KA`) completed 10/10 `VALID` with `0` lost RX bytes. Raw captures remain in private field storage outside the repository; SHA-256 digests below identify the exact source transcripts.

## Source Capture Manifest (SHA-256)

| File | SHA-256 |
| --- | --- |
| `captures/01-203856-PID_SCAN_1-2026-11-/raw.txt` | `8bd7a2f5603c66f3df8060081876792c030c01c1edbc419e7503b00ffc09214d` |
| `captures/02-203913-PID_SCAN_2-2026-11-/raw.txt` | `29834e5d66cbc01cf6ecea1a1db95f65cf94cbf83165a581b15ee265ae476b23` |
| `captures/03-203934-PID_SCAN_3-2026-11-/raw.txt` | `a64ebc5d184a5155a77e044db4ce5b98f47d2c7612bc3e2f0b32245677e933ea` |
| `captures/04-203947-PID_SCAN_4-2026-11-/raw.txt` | `43d595474170b1c1b08cf53a8ffc0de8bb119b9c187c9fb29e9fc6cd7a4e3795` |
| `captures/05-203959-PID_SCAN_5-2026-11-/raw.txt` | `d4f29750790d2372a00cb74f6467cdf8d454888a31b4be8d299ef9be7efd820f` |
| `captures/06-204011-PIDMAP_23-2026-11-/raw.txt` | `dfaffe77e1f685d64602a14e4a10bf6da3ef13609f2856c92cade1174227438f` |
| `captures/07-204041-DMR_RAM1-2026-11-/raw.txt` | `b2b9a1ef79ce182a66442a33d0a1c2b7cc9ed822b1244aa11bdc0a4e0034da1d` |
| `captures/08-204058-DMR_RAM2-2026-11-/raw.txt` | `5c777e09a729b0bc71d4eb1d86c773f8d7a07bab01f49c0c23be8591ec5ef92c` |
| `captures/09-204111-DMR_RAM3-2026-11-/raw.txt` | `c1e1f0f861b6b99bebf23d83e1a13a4baa969a3b29d2db28596cbf94c24581e3` |
| `captures/10-204126-BOTH-2026-11-/raw.txt` | `526e063420bcd26a847c61a88eb3ebd8e2a9aa7dd8769d10b9ef71d3672cbf5b` |

## Full `0x01..0xFF` Non-Zero PID Summary (73 Total)

After fixing the `00 00` data-boundary false frame sync in `app/js/frame-inspector.js` (so `PID_SCAN_4` decodes all 60/60 PIDs and reveals 16 non-zero PIDs in `0xB5..0xF0`), the complete `0x01..0xFF` sweep observed **73 non-zero PIDs**:

- **21 known `ALL_LIVE_PIDS`:** non-zero across `0x01..0x38`.
- **52 newly discovered non-zero PIDs (assigned to firmware v34 `PID_SCAN_NEW`):**
  `0x1C, 0x29, 0x2C, 0x31, 0x41, 0x45, 0x47, 0x48, 0x58, 0x5C, 0x60, 0x65, 0x67, 0x69, 0x6A, 0x6B, 0x6D, 0x6F, 0x70, 0x83, 0x87, 0x88, 0x89, 0x8F, 0x91, 0x93, 0x96, 0x99, 0x9C, 0x9E, 0xA1, 0xA2, 0xA4, 0xA7, 0xB3, 0xB7, 0xBD, 0xC9, 0xCB, 0xCD, 0xCE, 0xD0, 0xD2, 0xD8, 0xDB, 0xE0, 0xE3, 0xE7, 0xE8, 0xE9, 0xEB, 0xF8`

## Observed 10-bit 8061 A/D RAM Correlations (`DMR_RAM1`, `0x0108..0x0119`)

Cross-checking cold (`~29 °C`) vs warm (`~77 °C`) and two throttle sweeps against known PIDs identified nine candidate SME-105 A/D RAM pairs:

| RAM Address Pair | Observed Correlation | Notes |
| --- | --- | --- |
| `0x0108..0x0109` | `IOCC` (`PID 0x2E`) | 135 cold → 137 warm |
| `0x010A..0x010B` | `IVCAL` (`PID 0x0B`) | 509 counts (~2.485 V) |
| `0x010C..0x010D` | `IECT` (`PID 0x06`) | 548 @ 28.9 °C → 186 @ 76.7 °C |
| `0x010E..0x010F` | `IACT` (`PID 0x05`) | 541 @ 30.0 °C → 302 @ 56.7 °C |
| `0x0110..0x0111` | `IEGR` (`PID 0x07`) | 328 KOEO → 208..336 running (`03-214718-ALL` `IEGR`: 201..352) |
| `0x0112..0x0113` | `INDS` (`PID 0x2F`) | 1023 counts |
| `0x0114..0x0115` | `IEGO1` (`PID 0x08`) | 931 KOEO → 1021..1023 idle (`10-215054-DMR_RAM1`) |
| `0x0116..0x0117` | Matches PID `0x1C` | 619..627 KOEO → 650..692 running (active 10-bit A/D) |
| `0x0118..0x0119` | `ITP` (`PID 0x09`) | 179 closed (`0.87 V`) → 971 WOT (`4.74 V`) |

## Evening Engine-Running Verification (`car-session-2026-11-26-idle-pidscan`, `21:47–21:51`)

Eight consecutive vehicle captures on ESP32 firmware v34 (`boot_id=25FF3BD6`; `01`–`02` in the same export folder were the preceding bench `LISTEN_9600` checks) completed **8/8 `VALID`** with `0` lost RX bytes, `0` UART errors, and `100%` `TX_PAD` witness verification.

| File | Variant | SHA-256 |
| --- | --- | --- |
| `captures/03-214718-ALL-2026-11-/raw.txt` | `ALL` | `546b423f934ce6910c987837affb0da191c9ade4215a61f76e43ed489ea519b2` |
| `captures/04-214901-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `a62ca6c873a56373205748df7c6e3c5f4f679040a96d87efaba09d4baf2033a6` |
| `captures/05-214924-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `9223981c6f3cc3271cfda400e45e8cd5f1eac07b0575eb09bda6c7ed5226daab` |
| `captures/06-214939-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `e1365d86db4370536df0b17959bcfdbdefc23ca74e2566ad8347c9466c42e93c` |
| `captures/07-214955-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `d23b42fb0aab2d6ef979e60cc85bb2e619643d8a63e9b6db9f0e1681529e2f17` |
| `captures/08-215019-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `017f3b3c03219afc2d54ce8edeaa9c225533ae78292eff7b22b875e5218eb5ed` |
| `captures/09-215035-PID_SCAN_NEW-2026-11-/raw.txt` | `PID_SCAN_NEW` | `2bbf79bb38e702f0de0f7757082e3ecc4b4367273f510f81636f0785d8ab3562` |
| `captures/10-215054-DMR_RAM1-2026-11-/raw.txt` | `DMR_RAM1` | `ffc241cb03db9df52b7213609b7176517a9f212e0f03f12691f9e57fafe7e2b8` |

### Key Results

1. **`PID_SCAN_NEW` (`6/6` captures, `52/52` PIDs decoded each):**
   While the operator exercised throttle, interior blower + A/C clutch + radiator fan, brake pedal, handbrake, clutch pedal, and gears `1–R`, **50 of the 52 PIDs remained bit-for-bit identical constants** compared with KOEO. Two PIDs changed in these runs:
   - **`PID 0x1C`** (`0x0116..0x0117`): `619..630` at KOEO (supply-voltage hypothesis) → `650..692` dynamically updating while running; run `07-214955` stepped down from `688` to `650..662` (consistent with heavy electrical load when blower + A/C + radiator fan engaged). Exact divider scaling requires an independent reference measurement.
   - **`PID 0x2C`**: fixed at `2048` (`0x800`) at KOEO → stepped in multiples of `16` (`0x10`) while running (`1984..2016` in `04`, steady `2016` in `05..07`, `2000` dip in `08`, `2016→2032` in `09`), reproducing the external reference description (*"2048 off and a falling/rising pattern"*).
2. **`03-214718-ALL` (`93.5 s`, `11,589` values, `0` parity rejects):**
   Recorded Key ON (`VBAT 12.13 V`) → crank (`9.56 V` min, `BITMAP_0 0x800→0x880`, flare `1760 rpm`) → three throttle blips (to `ITP 229`, `1352 rpm`, `MAF 359`) → idle (`920 rpm`, `ECT 55.6 °C`). `IEGO1` climbed from `933` to `958–977`, `BITMAP_1 bit 0` stayed `0`, `KAMRF1` stayed `1.0`, `IOCC` dropped `137` (KOEO) → `55–56` (crank) → `73–76` (running), `IEGR` varied `201–352`, and `FMEM_FLAGS` / `FMEM_FLAG2` stayed `0x00`.
3. **`10-215054-DMR_RAM1` (`30 blocks`, `60/60` addresses):**
   Confirmed `0x0110..0x0111` (`208–336`, mostly `328`) matching `IEGR` (`PID 0x07`), `IEGO1` (`0x0114..0x0115`) reaching `1021–1023`, `0x0116..0x0117` matching `PID 0x1C` (`665–686`), plus two 16-bit little-endian RAM pairs (`0x0102..0x0103` & `0x011C..0x011D`) tracking `3525–3601` (`~4 × 881–900 rpm`), active `0x0106..0x0107` (`474–486`), `0x011A..0x011B` (`165–173`), incrementing `0x0132..0x0133` (`229..298`), and slow timer `0x013B` (`11..19`).

## `BITMAP_0/1` (Switches) & `FMEM_FLAGS/2` (Failure Memory) Status

- **`BITMAP_0` (`0x1A`) & `BITMAP_1` (`0x1B`):** Bit definitions in `app/js/pids.js` and `scripts/decode_live_pids.py` (`BITMAP_1` `bit3=A/C selected`, `bit7=AM2`) remain **community reference (`flxkrmr`), not OEM-proven for `97AB-12A650-KA / KALE`**. Observed values across `2026-11-05..26` are `BITMAP_0 ∈ {0x800, 0x880, 0xA80, 0xC80, 0xE80}` (cranking turns `bit 7` on; historical warm driving toggled `bit 10` and `bit 9`) and `BITMAP_1 ∈ {0x010, 0x012, 0x030, 0x032}` (`bit 4` always set, `bit 5` toggling on flares/high-idle/decel, `bit 0` always `0`).
- **`FMEM_FLAGS` (`0x24`) & `FMEM_FLAG2` (`0x25`):** Neither `flxkrmr` nor prior SME-105 audits establish per-bit OEM definitions; all bits remain labeled unverified and zero does not guarantee empty DTC storage. `FMEM_FLAG2` remained `0` in all historical exports and `03-214718-ALL`. `FMEM_FLAGS` was `0` in `03-214718-ALL`, while historical Nov 5–6 recordings (`2`, `8`, `10`, `34`) showed `Bit 3` (`0x08`) setting selectively during low/unplugged `MAF` (`MAF = 23` / `59`), `Bit 1` (`0x02`) latching once warm (`ECT 90–92 °C`), and `Bit 5` (`0x20`) pulsing once (`4.7 s`).
- **Next isolation check:** Switch tests (`clutch`, `1–R` vs neutral, `brake`, steering lock PSP, blower/A/C, headlights) were exercised during `PID_SCAN_NEW`, which omits the two switch words and INDS but includes four other low-numbered PIDs. A single `60–90 s` timed `ALL` capture holding each input for `~5 s` is required to observe `BITMAP_0`, `BITMAP_1`, and `INDS` directly under those inputs.


## December 4 follow-up on unlabeled channels

I replayed the six November 26 running scans above with the repository frame inspector and PID decoder, accepting complete 52-channel mode-21 blocks with zero reported data-word parity failures. Each scan supplied 25 such blocks. Across **150 blocks and 7,800 channel readings**, only 0x1C and 0x2C changed. The 50 others were constant under these conditions. The November 27 and 29 ALL recordings use the firmware's normal 39-channel map, which omits both 0x1C and 0x2C.

| Field | Additional evidence | What remains open |
| --- | --- | --- |
| PID 0x1C | The earlier full-range scan sampled 0x1C and the known VBAT channel within each of 25 complete blocks. At key-on, 0x1C ranged from 628 to 630 counts while ECU-reported VBAT ranged from 12.125 to 12.250 V. The running targeted scan shows a wider 0x1C range but omits VBAT. | The narrow paired voltage range cannot establish a slope or sensor identity. A synchronized meter reading across several load levels would discriminate the supply-voltage hypothesis. |
| PID 0x2C | In 150 running blocks the raw histogram was 1984 ×1, 2000 ×16, 2016 ×122, 2032 ×11. All 25 earlier key-on blocks read 2048. In the running scan where 0x1C fell from 688 toward 650, 0x2C held 2016 in all 25 blocks. | The two channels can move independently. The 16-count steps are reproducible. Their physical unit and function are unknown. |
| RAM 0x0102 and 0x011C, little-endian words | In two key-on RAM1 captures both words were zero in all 25 complete blocks apiece. In the running capture they differed in **all 25** complete blocks. The second word minus the first ranged from −4 to +16 counts. The words occupy different poll slots. | Both follow an RPM-like range. Sampling at different times could explain the difference even if they have the same underlying source. |
| RAM 0x0132–33 and 0x013B | Across 8.640 s from first to last complete block, the little-endian word at 0x0132 rose 229→298 while running, about 8 counts/s. It stayed zero across equal-length windows in both key-on captures. Byte 0x013B advanced by eight in **all three** windows. | The evidence distinguishes their behavior with the engine off. Counter semantics and calibration names remain open. |

The comparison uses complete blocks to avoid joining byte halves across a truncated final frame. The RAM controls are the November 26 afternoon capture 18, stage-one capture 07 and evening capture 10. The PID control is stage-one capture 01. The running set is evening captures 04 through 09.

[November 27 and 29 switch words, failure flags and bridge handshake evidence](sme105-phone-investigation-2026-12-03.md#firmware-and-unlabeled-data-follow-up)
