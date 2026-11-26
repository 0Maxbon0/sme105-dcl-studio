# SME-105 DMR and PID-map field evidence

Read-only analysis generated from existing captures on 2026-11-26. Source capture bytes were not copied into the repository. CART frames were reconstructed with `app/js/frame-inspector.js`; DMR bytes below are parity-valid observed first bytes, unscaled and without inferred sensor names. SHA-256 is over the source file bytes.

## Capture results

| Capture filename (relative to source root) | Profile | Command evidence | IW1 modes × blocks | Observed data bytes by mode | RX bytes | SHA-256 |
|---|---|---|---|---|---:|---|
| `phone-2026-11-08-readonly-audit/reconstructed-captures/31-152200-MEM_SINGLE/raw.txt` | MEM_SINGLE | 42F3 | 42×1 | mode 42:  | 3992 | `03e311eb4e1e357cea3ab8a6afcef6371af9eba25eb0b7c165dfccc3f817e487` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/30-152139-MEM_OFF0/raw.txt` | MEM_OFF0 | 42F3 | 42×1 | mode 42:  | 4502 | `9dde424904278ae19f863bbeacb2fc56653b543f97f7b36202563a1d68be2d66` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/25-151954-PIDMAP_ALT/raw.txt` | PIDMAP_ALT | 004E | none | no parity-valid DMR data bytes | 3800 | `d5d7ff968dcfd4386a6621b513cfa4b873896c3ac0c91cf73a53d2a30083c2e6` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/28-152026-BOTH/raw.txt` | BOTH | 271E | 27×1 | mode 27:  | 3816 | `705c1f88093a9efd5d4d7fd645cbff68c15eed5ab65a701006d383765869f528` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/37-153012-ALL/raw.txt` | ALL | not recorded | 21×57,41×1 | mode 21: ; mode 41:  | 10502 | `e5473401433b11d95966ef7c6086e502faa66de78c7fc7292e4269e344056870` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/32-152217-MEM_PARITY/raw.txt` | MEM_PARITY | 42F3 | 22×39,42×1 | mode 22: 00×76, B1×40, 60×39, FC×39, 0C×39, D8×39, CF×38, 0F×37, 9F×4, C2×3, DD×2, 08×2; mode 42:  | 4887 | `ca7fc3cbc932f52c87905d4142f35ae829539d9feaf27c064151c8f3f2ebd5e1` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/27-152015-DMR/raw.txt` | DMR | 22C6 | 22×1 | mode 22:  | 3943 | `9d19a83fc9d04667ac0ec8a69c6f70eebb6b24bae2f23c3a9a2e93a2b91dc85b` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/24-151944-PIDMAP/raw.txt` | PIDMAP | 005E | none | no parity-valid DMR data bytes | 4008 | `dbd3c299039a75e7d88a27d0fe0924097c525c121da7cba6614a67c36768d263` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/29-152110-MEM/raw.txt` | MEM | 42F3 | 42×1 | mode 42:  | 4486 | `fd3f90d04686922ef1d67c7016f617804581d55de84cfc9a7726e2fd025e2fc1` |
| `phone-2026-11-08-readonly-audit/reconstructed-captures/26-152005-DMRMAP/raw.txt` | DMRMAP | 242E | 24×1 | mode 24: 00×200 | 4231 | `9df03fcb7f747a137a52f1dfc7f0e1013cdce0d7ecbb0a12b0c4916f3cd21993` |
| `phone-2026-11-11-readonly/selected/2026-11-11_164857_9c2b7515/raw.txt` | ALL | not recorded | 21×1101,41×1 | mode 21: ; mode 41:  | 196204 | `09f54420eb9f11d70d238f2a4286a8da0ecac91d6f4d80ec1645373abd268fb5` |
| `phone-2026-11-11-readonly/selected/2026-11-11_161858_08149c29/raw.txt` | ALL | not recorded | 21×927,41×1 | mode 21: ; mode 41:  | 165350 | `9d81f6aae40cd70e231ee70f8b805f68194934b800d4201555980997116ff645` |
| `2026-11-06/phone-downloads/eec-iv-2026-11-06T05-21-36.txt` | ALL | not recorded | 21×4381,41×1 | mode 21: ; mode 41:  | 780080 | `26371314108599e32769f55e3e8b9d4d1e99dc58c486bec72d97d0025633b6d0` |
| `2026-11-06/phone-downloads/eec-iv-2026-11-05T16-43-25.txt` | ALL | not recorded | 21×127,41×1 | mode 21: ; mode 41:  | 22963 | `f7924508b4b8841bb7d095b07ab7c9d7f94ad25c879552d074246ea0565f3190` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_13-27-23_77b5a33c/original-raw.txt` | ALL | not recorded | 21×310,41×1 | mode 21: ; mode 41:  | 55540 | `d858dfe18d3a27df73debd1a5277aad453d09ef0f15a5c961fd19461c100fa84` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_10-50-29_836c0cb4/original-raw.txt` | ALL | not recorded | 21×2340,41×1 | mode 21: ; mode 41:  | 416769 | `91fe0066ebb503f9b130dae070613a43eb4fe2035959d3d9c47a80a733d11461` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_15-15-33_78088f1f/original-raw.txt` | ALL | not recorded | 21×671,41×1 | mode 21: ; mode 41:  | 119789 | `62c24b954545e83aec1822454a4e79c742a5620b18ba78f376e75d9f8beefbf0` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-19-33_02203546/original-raw.txt` | ALL | not recorded | 21×3440,41×1 | mode 21: ; mode 41:  | 612652 | `f70e54c1921ff774e99680c1dbe5dd41cc6bc16fabf8eae4d8b822fc34e01dfe` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_11-06-52_aa0d9b24/original-raw.txt` | ALL | not recorded | 21×194,41×1 | mode 21: ; mode 41:  | 34826 | `b12141852ba38bfee4f796019e84d518d2468844db5694c9585ab94f77480229` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-49-33_ecda1384/original-raw.txt` | ALL | not recorded | 21×523,41×1 | mode 21: ; mode 41:  | 93380 | `d64b2dcbefd0bfaf61b0941f60fd97ce65d4b31f3abe65b0127ed1c781e5152a` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_15-13-07_2b34d877/original-raw.txt` | ALL | not recorded | 21×43,41×1 | mode 21: ; mode 41:  | 7948 | `313a1f8ba7629e65151bab0c7211ff717b12818b5c2f53fab18f851574aa328e` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-44-58_64ba298d/original-raw.txt` | ALL | not recorded | 21×147,41×1 | mode 21: ; mode 41:  | 26522 | `aa92fecb693e5831049684d2c716b158ac4d7209465d615573f71add0c65842d` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-45-56_b7157bf3/original-raw.txt` | ALL | not recorded | 21×253,41×1 | mode 21: ; mode 41:  | 45288 | `88b0836ce85c9819766b7c604e4b6427c5a50299c57cfcb23fa1f9c1d36037f7` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_13-23-00_874c380d/original-raw.txt` | ALL | not recorded | 21×31,41×1 | mode 21: ; mode 41:  | 5850 | `aa18f22632d8bf66fe7d7ae63ce71d9d1ad1c3b8f113c4c6da4b3257b2e5f05e` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-53-04_37902ec2/original-raw.txt` | ALL | not recorded | 21×104,41×1 | mode 21: ; mode 41:  | 18823 | `4b50a4f7065d1dc3f17b3d88e31299c69dd25960339533022bb46d475f61e310` |
| `2026-11-06/phone-pull-1533-readonly/2026-11-06_09-40-31_8477fa4c/original-raw.txt` | ALL | not recorded | 21×296,41×1 | mode 21: ; mode 41:  | 52872 | `efe21096bb19a0fff38544a3c27678d0d80539fb25d5ddf017e11e1c85bc1070` |
| `2026-11-07/phone-pull-0058-readonly/diagnostic-run-af4fed8a-recovered/raw.txt` | ALL | not recorded | 21×1414,41×1 | mode 21: ; mode 41:  | 251966 | `14004755b7ecf5e1bbd46270b8be301991ff075ac2d777172e11033c6ecae7d1` |
| `2026-11-07/phone-pull-0058-readonly/diagnostic-run-70d0bc7f-recovered/raw.txt` | ALL | not recorded | 21×2821,41×1 | mode 21: ; mode 41:  | 502411 | `c8b7bf8a9e860cc5f08f07c46927d3f0e46788bac15e0983f7b8d9e066170952` |
| `2026-11-07/phone-pull-0058-readonly/diagnostic-run-17004e46-recovered/raw.txt` | ALL | not recorded | 21×2611,41×1 | mode 21: ; mode 41:  | 464963 | `ebcc589183f2b14e4d47d93c97a72ad7b88a96aad5c8eb1b43302bd5d2b043a7` |

## Evidence-qualified findings

- **2293:** `phone-2026-11-08-readonly-audit/reconstructed-captures/32-152217-MEM_PARITY/raw.txt` — IW1 modes 22×39,42×1; mode 22: 00×76, B1×40, 60×39, FC×39, 0C×39, D8×39, CF×38, 0F×37, 9F×4, C2×3, DD×2, 08×2; mode 42: ; SHA-256 `ca7fc3cbc932f52c87905d4142f35ae829539d9feaf27c064151c8f3f2ebd5e1`.
- **242E:** `phone-2026-11-08-readonly-audit/reconstructed-captures/26-152005-DMRMAP/raw.txt` — IW1 modes 24×1; mode 24: 00×200; SHA-256 `9df03fcb7f747a137a52f1dfc7f0e1013cdce0d7ecbb0a12b0c4916f3cd21993`.
- **22C6:** `phone-2026-11-08-readonly-audit/reconstructed-captures/27-152015-DMR/raw.txt` — IW1 modes 22×1; mode 22: ; SHA-256 `9d19a83fc9d04667ac0ec8a69c6f70eebb6b24bae2f23c3a9a2e93a2b91dc85b`.
- **271E:** `phone-2026-11-08-readonly-audit/reconstructed-captures/28-152026-BOTH/raw.txt` — IW1 modes 27×1; mode 27: ; SHA-256 `705c1f88093a9efd5d4d7fd645cbff68c15eed5ab65a701006d383765869f528`.
- **PIDMAP_ALT PID map:** `phone-2026-11-08-readonly-audit/reconstructed-captures/25-151954-PIDMAP_ALT/raw.txt` — 0 parity-valid nonzero PID indexes decoded; SHA-256 `d5d7ff968dcfd4386a6621b513cfa4b873896c3ac0c91cf73a53d2a30083c2e6`.
- **PIDMAP PID map:** `phone-2026-11-08-readonly-audit/reconstructed-captures/24-151944-PIDMAP/raw.txt` — 0 parity-valid nonzero PID indexes decoded; SHA-256 `dbd3c299039a75e7d88a27d0fe0924097c525c121da7cba6614a67c36768d263`.

The MEM_PARITY capture maintained mode 22H for 39 blocks after the `2293` continuation, with parity-valid bytes including 00, B1, 60, FC, 0C, D8, CF and 0F. The `242E` capture returned 200 parity-valid zero bytes in mode 24H. The standalone `22C6` DMR and `271E` BOTH captures each contained one status block in their respective modes but no parity-valid IW2..IWE data bytes. Separate `42F3` MEM and `MEM_OFF0` candidates showed mode 42H only in the aligned capture. These results describe captured bytes and frame alignment; they do not assign meaning to the bytes or prove all candidate semantics. No raw private log lines are reproduced.
