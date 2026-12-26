# EscortScope 2.6.0 • Android build 40

19 December 2026 • Local debug candidate • Ford Escort 1.6 Zetec-E • SME-105 KALE

## Instruments

With the vehicle safely parked, open Live → Instrument cluster → Preview. This isolated example sends no commands. Exit preview and use Live → Engine or All through the existing confirmation flow for a real recording. The cluster opens in portrait. The rotate control changes orientation. Exit via Live or Android Back to restore the previous orientation without stopping the recording. Stop ends the recording. Only use the app while stationary. It is a diagnostic display and cannot replace the vehicle instruments.

The tachometer uses N and the speedometer uses VS converted from mph to km/h. Engine and All include both. Idle and Air / spark omit VS. A stationary, disconnected, noisy or mechanically disturbed VSS can be misleading. Saved sessions, replay and old data never authorize a shift reminder. The age indicator tracks phone-side sample age. Clock time on Wi-Fi starts when the native plugin receives the line. BLE time starts in the JavaScript receive path. The display blanks samples older than 950 ms, including when traffic stops. Rev and speed dial colours are visual scale markings only.

Tap Alert to cycle through user preferences from 2,000 to 4,500 RPM or Off. The default is 3,000 RPM. The reminder uses recent RPM, speed and load, recent increasing or steady RPM and speed, stable RPM/speed ratio and part throttle when APT is available in All. No confirmed manual gear, clutch, torque curve, road gradient, legal limit or manufacturer shift map is available. A cue can occur in top gear. It is a configurable RPM reminder only.

## Android connection

The active Android connection stays owned by the connected-device foreground service and CPU wake lock. This build adds Wi-Fi lock management while that connection is wanted and requests high BLE priority while recording. Android decides whether to honour these hints. Returning to the app rechecks service protection. Screen-on is scoped to the instrument view. Incoming calls and Home do not request disconnect. Removing the task from Recents closes both transports. The explicit disconnect control still works. A force stop, system process termination, permissions, power management, radio loss, ESP reset or ECU disconnect can interrupt an active link. The existing three-hour capture limit and safety cutoffs remain. Keeping a connection active uses battery.

## Checks and limits

- The Android application debug build and signature verification succeeded. Nine app JVM tests passed. The JavaScript suite passed 396 tests with zero failures and nine skipped external capture tests.
- Headless Chrome rendered six portrait/landscape viewports from 320 × 568 to 915 × 412. Preview is simulated. The synthetic desktop benchmark measured 120 updates with a 16.9 ms p95 to the next animation-frame DOM update, excluding radio, ECU and screen scanout.
- Offline replay of the bundled engine-off recording decoded 3,717 readings. Both N and VS had a median 360 ms sample spacing in that file. No shift alert was raised. A screen refresh cannot produce a new measurement between ECU samples.
- No installation, flash, live phone call, live radio or in-car test was performed. The firmware remains v36. The separate BLE and Wi-Fi binaries are prior unchanged alternatives. No firmware update is required for preview. No J3, K-Line activation or ECU calibration changes were made.
