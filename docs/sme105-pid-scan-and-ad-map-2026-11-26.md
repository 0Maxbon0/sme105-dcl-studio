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

Cross-checking cold (`~29 °C`) vs warm (`~77 °C`) and two throttle sweeps against known PIDs established 8 SME-105 A/D RAM pairs:

| RAM Address Pair | Observed Correlation | Notes |
| --- | --- | --- |
| `0x0108..0x0109` | `IOCC` (`PID 0x2E`) | 135 cold → 137 warm |
| `0x010A..0x010B` | `IVCAL` (`PID 0x0B`) | 509 counts (~2.485 V) |
| `0x010C..0x010D` | `IECT` (`PID 0x06`) | 548 @ 28.9 °C → 186 @ 76.7 °C |
| `0x010E..0x010F` | `IACT` (`PID 0x05`) | 541 @ 30.0 °C → 302 @ 56.7 °C |
| `0x0112..0x0113` | `INDS` (`PID 0x2F`) | 1023 counts |
| `0x0114..0x0115` | `IEGO1` (`PID 0x08`) | 931 counts |
| `0x0116..0x0117` | Matches PID `0x1C` | Live 10-bit count 627..630 |
| `0x0118..0x0119` | `ITP` (`PID 0x09`) | 179 closed (`0.87 V`) → 971 WOT (`4.74 V`) |
