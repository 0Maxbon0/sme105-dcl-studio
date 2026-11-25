# SME-105 CART status evidence, 2026-11-26

Offline decode of IW1 status words already present in field captures. No serial port, phone, or vehicle was opened. Private recordings were read in place and were not copied into this repo. ZIP members were read with `zipfile` and not extracted.

## Method

Frame boundaries come from `parseRawTranscript` in `app/js/frame-inspector.js`. Status decoding is `app/js/cart-status.js` and `src/ford_dcl/cart_status.py`. The walk is `scripts/cart_status_report.py`.

LHBH1 chapter 13 (OpenEEC `LHBH1.TXT`, pages 13-8 through 13-11) puts the diagnostic status in **IW1 of frames 4..B** after a DIAGMODE in `00H..7FH`:

| Frame | Field |
| --- | --- |
| 4 | Current DIAGMODE |
| 5 | Next block's DIAGMODE |
| 6, 7 | DCL error/flag register, low byte then high byte |
| 8, 9 | DMR base, low byte then high byte |
| A, B | ROM calibration ID, low byte then high byte |
| C..F | Idle |

Bit 14 of that 16-bit flag word is self-test complete. LHBH1 initializes the register to `BC1FH`. A DPS with bad vertical parity, or an idle slot where a request was required, is discarded. Idle is a 12-bit field of all ones. `flxkrmr` `Cart.h` / `Cart.cpp` uses the same frame numbers and takes the status byte from the first byte of the word. `Cart.h` spells frame A `ROM_ID_LOG` and frame B `ROM_ID_HIGH`; `handleStatusSlot` does not decode ROM or DMR.

Each wire word is 12 data bits (bits 0–7 in the first byte, bits 8–11 in the second byte's low nibble) plus a parity nibble `lo ^ hi ^ data ^ 0xA`. The status fields above are bytes, so the decoded value is the first byte when parity matches. Inspector frames store that word as slot 1 (`IW1`); the ID word is slot 0.

**Acceptance** here means a parity-valid frame-4 byte equal to the command word's first byte, on a block at or after the command. Command time is the earlier of a `TX_PAD` stamp and a parity-valid `01B0 FF5F <CMD> …` echo. A match that was already the current mode before that time is marked weak. Mode `80H` is outside the `00H..7FH` range for which LHBH1 promises this status display.

Scanned roots: `~/maximizotech/sme105-field-evidence` and repo `captures/`. 234 paths collapsed to 112 unique SHA-256 transcripts. Hashes below are of the transcript bytes.

## Evidence levels

| Level | Use |
| --- | --- |
| Observed | Parity-valid IW1 bytes, or a measured frame period, in a named capture |
| Inferred | A 16-bit assembly, a mode match, or a flag name taken from LHBH1 |
| Unknown | Not present in these status words |

## ROM calibration ID

**Observed byte pair, every dissenting value absent.** Across 22,886 parity-valid frame-A/frame-B pairs in 41 transcripts, frame A is `AD` (`ADD0`) and frame B is `38` (`3810`). Two further frame-A words are `AD` without a parity-valid partner. No other low or high byte appears.

**Inferred 16-bit ID `38AD`.** LHBH1 says frame A is the low byte and frame B the high byte, so the integer is `(0x38 << 8) | 0xAD = 0x38AD`. The other assembly is `AD38`. The flag register's power-up value decides which order this ECU actually uses: see below. Until that order is treated as proven for the ROM field specifically, both integers stay on the record. The stable calibration identity of this ECU is the pair AD/38, not a second ID.

The same pair is in the November 4 stored-code captures and in every later live, KOEO, KOER, and memory capture that contained a status block. It does not change with DIAGMODE.

## Byte order

**Observed for the flag word.** Five blocks show `F6=1F40 F7=BCD0`, which is low `1F` and high `BC`. That is LHBH1's init value `BC1F` only when frame 6 is the low byte. The swapped assembly would be `1FBC`, which is not the documented init value. Those blocks are:

| Capture | SHA-256 | Flags |
| --- | --- | --- |
| `reconstructed-captures/18-151702-ECU_STATUS/raw.txt` | `f1f6d1bdcefaff32ba28c9046d46b91a91f4b9d0f1d0434ccd4bdee19f64c375` | `BC1F` |
| `reconstructed-captures/29-152110-MEM/raw.txt` | `fd3f90d04686922ef1d67c7016f617804581d55de84cfc9a7726e2fd025e2fc1` | `BC1F` |
| `reconstructed-captures/30-152139-MEM_OFF0/raw.txt` | `9dde424904278ae19f863bbeacb2fc56653b543f97f7b36202563a1d68be2d66` | `BC1F` |
| `reconstructed-captures/31-152200-MEM_SINGLE/raw.txt` | `03e311eb4e1e357cea3ab8a6afcef6371af9eba25eb0b7c165dfccc3f817e487` | `BC1F` |
| `captures/SME105_97AB/20261104T153152909078Z-usb-bridge.txt` | `c028a262de5f8996e6dddc8daa899038db7ae7d16fc341fafb13d938dbda4a0e` | `BC1F` |

Paths under `reconstructed-captures/` are members of `phone-2026-11-08-readonly-audit/sme105-2026-11-08-all-37-captures.zip` (and the matching extracted tree). **Inferred:** the same low-then-high frame convention is what makes the ROM pair read as `38AD`. **Unknown:** no ROM constant in LHBH1 independently checks that integer.

Every parity-valid flag word in the whole set ends in `1F`. The low byte never left the power-up value. Only the high byte moves: `BC`, `AC`, `EC`, or `FC`.

## Which commands the ECU actually entered

Current mode is frame 4. Next mode is frame 5. One-shot reads show current = command and next = `FF` (idle). Repeating self-test and live reads keep current and next on the commanded mode.

| Command | Accepted | Mode seen | Cadence of the response block | Flags | Representative capture | SHA-256 |
| --- | --- | --- | --- | --- | --- | --- |
| `260E` | yes | `26`, next `FF` | one block at 42.5 ms | `FC1F` (bit 14 set) | discovery `captures/01-STORED_0E/raw.txt`; also `19-151728-0E` and `captures/SME105_97AB/20261104T143804949449Z-usb-bridge.txt` | `af53f8613a589efb45f51d77669358a575b200c81923e84e78b253a11d635b56` |
| `26A4` | yes | `26`, next `FF` | one block at 17.5 ms | `FC1F` | discovery `captures/02-STORED_A4/raw.txt`; `captures/SME105_97AB/20261104T144256788073Z-usb-bridge.txt` | `b16fa3f5768115c4ceb5d289912cad00c074857c8d84219a97fe7aa3deb447f2` |
| `253E` | yes | `25`, next `25` while held | 42.5 ms sustained | `AC1F` then `EC1F` | `33-152320-KOEO/raw.txt` (75 of 88 blocks complete); `34-152500-KOER/raw.txt` (267 of 353) | `aad153da22533fd63739d2994f9f1ae7c81f117013ca89aba0312674df00f7b6` |
| `4196` | yes | `41`, then next `21` after the following `21F6` | 22.5 ms once values flow | `AC1F` (bit 14 clear) | live captures below | — |
| `21F6` | yes | `21`, next `21` | 22.5 ms sustained | `AC1F` | 20 unique live transcripts; example `2026-11-06_07-21-36_9f03ec4b/original-raw.txt` (4,382 flag pairs) | `26371314108599e32769f55e3e8b9d4d1e99dc58c486bec72d97d0025633b6d0` |
| `0381` | yes | `03`, next `FF` | stays 10.0 ms | `BC1F` on capture 18; `FC1F` on capture 23 | `18-151702-ECU_STATUS`, `23-151932-ECU_STATUS` | `f1f6d1bdcefaff32ba28c9046d46b91a91f4b9d0f1d0434ccd4bdee19f64c375`, `149242c4c50a7d58284b50555a421300c488486485ed53aac9781e132977424d` |
| `005E` | no | no IW1 | stays 10.0 ms | none | capture 24 `24-151944-PIDMAP/raw.txt` | `dbd3c299039a75e7d88a27d0fe0924097c525c121da7cba6614a67c36768d263` |
| `004E` | no | no IW1 | **one 16-frame cycle at 42.5 ms, headers only** | none | capture 25 `25-151954-PIDMAP_ALT/raw.txt` | `d5d7ff968dcfd4386a6621b513cfa4b873896c3ac0c91cf73a53d2a30083c2e6` |
| `242E` | yes | `24`, next `FF` | one block at 42.5 ms | `FC1F` | capture 26 `26-152005-DMRMAP/raw.txt` | `9df03fcb7f747a137a52f1dfc7f0e1013cdce0d7ecbb0a12b0c4916f3cd21993` |
| `22C6` | yes | `22`, next `FF` | one block at 22.5 ms | `FC1F` | capture 27 `27-152015-DMR/raw.txt` | `9d19a83fc9d04667ac0ec8a69c6f70eebb6b24bae2f23c3a9a2e93a2b91dc85b` |
| `271E` | yes | `27`, next `FF` | one block at 42.5 ms | `FC1F` | capture 28 `28-152026-BOTH/raw.txt` | `705c1f88093a9efd5d4d7fd645cbff68c15eed5ab65a701006d383765869f528` |
| `42F3` | yes | `42`, next `FF` or `22` | one block at 15.0 ms | `BC1F` | captures 29–31 | `03e311eb4e1e357cea3ab8a6afcef6371af9eba25eb0b7c165dfccc3f817e487` (single) |
| `22D3` | no | current stays `42`; next byte is `22` for that one block | 15.0 ms does not continue | `BC1F` | captures 29 and 30 | `fd3f90d04686922ef1d67c7016f617804581d55de84cfc9a7726e2fd025e2fc1` |
| `2293` | yes | `42` then `22`, next `22` | 15.0 ms for 40 blocks | `AC1F` | capture 32 `32-152217-MEM_PARITY/raw.txt` | `ca7fc3cbc932f52c87905d4142f35ae829539d9feaf27c064151c8f3f2ebd5e1` |
| `80CE` | no mode byte | no IW1, cadence stays 10 ms while frames exist | — | none | `captures/SME105_97AB/20261104T152920262127Z-usb-bridge.txt` | `7f5774be5ac796e59ff1f7672fbed2803320509465b80f5cdca017a2fafce5ab` |

Status hex for a stored-code block, identical on `260E` and `26A4`:

`F4=26E0 F5=FFA0 F6=1F40 F7=FC90 F8=00A0 F9=00A0 FA=ADD0 FB=3810`

`0381` is the same tail with `F4=0390`. KOEO/KOER after the bit-14 transition: `F4=25D0 F5=25D0 F6=1F40 F7=EC80` and the same DMR/ROM tail. Before that transition, `F7=ACC0`.

`21F6` / `4196` were accepted on the November 4 live sessions and on the November 6 and November 11 driving captures. Mode sequence is `41 → 21`. ROM stays `38AD`. Bit 14 stays clear (`AC1F`). The November 6 set is many copies of the same transcripts inside the verified ZIP and the extracted tree; the table counts unique hashes.

Early `EVENT`-only `260E` / `26A4` rows (`20261104T141106825311Z`, `20261104T140314560274Z`) never produced a parity-valid mode byte. Those are failed attempts, not counterexamples to the later accepted reads.

## Self-test complete

**Observed.** Bit 14 is bit 6 of the frame-7 byte. `ACC0` is high byte `AC` (bit clear). `EC80` is high byte `EC` (bit set). They differ only in that bit. KOEO capture 33 holds `AC1F` for 13 blocks, then `EC1F` for 75. KOER capture 34 holds `AC1F` for 86 blocks, then `EC1F` for 267. The partial 4 November attempt `20261104T153152909078Z` did enter mode `25` for one 42.5 ms block, but flags stayed `BC1F` and bit 14 never set.

`FC1F` (high byte `FC`) also has bit 14 set. It is the one-shot pattern for `260E`, `26A4`, `242E`, `22C6`, `271E`, and the later `0381`. It also sets the bad-diagnostic-parameter bit (bit 12) that is set in the power-up value. **Inferred:** that bit is sticky across commands in one key cycle. Capture 18 (`0381`, flags still `BC1F`) is the counterexample from before those one-shot reads. **Unknown:** which of bits 10–13 and 15 are live faults versus leftover init bits. The low byte `1F` matches init and never changed, so those low-bit names were not exercised.

## DMR base

**Observed `0000` in all 22,889 parity-valid pairs**, including after `242E`, `22C6`, `42F3`, and `2293`. Swapped order is the same value. **Unknown:** whether a non-zero base would appear if a qualifier carried a real address. These captures do not show one.

## Capture 25 (`004E`) is a cadence change with no status word

`25-151954-PIDMAP_ALT/raw.txt` (`d5d7ff968dcfd4386a6621b513cfa4b873896c3ac0c91cf73a53d2a30083c2e6`) pad-verified `004E`. Fifty-nine blocks stay at 10.0 ms. One 16-frame cycle is at 42.5 ms. Those 16 frames reconstruct as **IW0 headers only**. There is no IW1, so there is no current mode, flag, DMR, or ROM word in the response. Frame 14's header is `004E`. That is the frame-ID word for ID `0xE` with data byte 0, the same shape as every other header in that cycle (`00B1`, `0082`, …, `005F`). It is not the command and it is not a status field.

`005E` (capture 24, `dbd3c299039a75e7d88a27d0fe0924097c525c121da7cba6614a67c36768d263`) is the parity-invalid literal. Cadence stays 10.0 ms and IW1 is absent. That matches LHBH1 discarding a bad DPS. `004E` is the parity-valid form and is the one that moved the frame period. It still did not publish DIAGMODE `00`.

## What did not decode

| Outcome | Unique transcripts | Why |
| --- | --- | --- |
| Status decoded | 41 | At least one parity-valid IW1 in frames 4–B |
| No `RX` / `RXB` | 56 | Logs, manifests, bench text, and other non-CART files in the tree |
| Frames aligned, IW1 missing | 11 | Header-only CART, including `004E`, `005E`, and `80CE` sessions. `80CE` is outside the `00H..7FH` status display |
| IW1 present, parity failed, no mode | 4 | Short or broken early transcripts (`20261103T202539537314Z`, `20261103T202934803038Z`, `20261104T140314560274Z`, `20261104T154737715201Z`) |

No capture with a decodable status block disagreed about the ROM bytes.

## Next ECU experiments

These are inferences from the status words, not a request to run them now.

1. **Key-on `0381` before any other command.** Capture 18 still shows power-up `BC1F`; capture 23 shows `FC1F` after other reads. One cold `0381` separates sticky flags from the status command itself. Cadence will probably stay 10 ms. That is not a failure.
2. **Do not send `005E` or `22D3` again.** `005E` fails parity and produced no response. `22D3` set next-mode `22` for one block and did not hold current mode. `2293` is the continuation that held mode `22` for 39 blocks.
3. **Leave `004E` unless a scope is on the bus.** The phone stream already shows the 42.5 ms cycle is headers only. Another phone capture will not reveal bytes that were not in RX. A scope would answer whether the ECU drove data slots the UART never logged. Do not read frame 14's `004E` header as payload.
4. **ROM does not need another command.** A passive listen on the next key-on is enough to see whether `ADD0` / `3810` is still the pair. Do not clear codes or change baud to "refresh" it.
5. **KOEO bit 14 is already shown.** A future self-test can stop when frame 7 changes from `ACC0` to `EC80` instead of running a fixed timer. That bit is not, by itself, "this one-shot command finished": `FC1F` is set on stored-code blocks too.
