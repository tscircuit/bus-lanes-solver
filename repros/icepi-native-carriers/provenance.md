# Native iCEPi carrier choices

This is the unchanged 50-connection BusLanesPipelineSolver request captured from Core's ordinary public TSX iCEPi circuit. It contains the original pads, widths, clearances, layer domains and three length-only differential pairs; no copper was supplied.

Source: [ordinary TSX fixture](https://github.com/ShiboSoftwareDev/core-ddr-benchmark/blob/5e0b15b0d65b3cb64ceb5cfd092c456224dedccd/user-circuits/icepi.tsx), benchmark correction #37. That correction removes saved KiCad tuning-tool settings that were incorrectly imported as design rules; it does not change geometry or manufacturer rules.

Captured with Core b0b20814972832ddbc527a672222226bdcce985c and Bus 1221994040a1f5bff42bf444f83b731d238006ed. The native JSON SHA-256 is `0fee177b5b9e853613bdaad1499f847ab66020cddad0f3884fc5cefb2beddc69`.

Run `timeout 120s bun repros/icepi-native-carriers/reproduce.ts`. The existing surface search accepts only a single inner carrier or the two outer layers, so this request's four permitted carriers do not enter it. Core exhausts its unchanged 120-second budget with no exported routes. The stacked fix retains the native request and extends the existing negotiation rather than introducing another solver.

This reproduction changes no routing code. Its fresh AM3352 base/head acceptance and completed-output gallery must be reported before it is ready for review.
