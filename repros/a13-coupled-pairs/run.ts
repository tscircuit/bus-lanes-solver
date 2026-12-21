import { readFileSync, writeFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import { pairCouplingReports } from "../../lib/pair-coupling"
import { pairLengthReports } from "../../lib/route-lengths"
import type { SimpleRouteJson } from "../../lib/types"

const input = JSON.parse(
  gunzipSync(
    readFileSync(new URL("./input.json.gz", import.meta.url)),
  ).toString(),
) as SimpleRouteJson
const solver = new BusLanesPipelineSolver(input, { reserveEscapeSites: "auto" })
const started = performance.now()
while (
  !solver.solved &&
  !solver.failed &&
  performance.now() - started < 120_000
)
  solver.step()
const seconds = (performance.now() - started) / 1000
console.log(
  JSON.stringify({
    solved: solver.solved,
    requested: input.connections.length,
    connected: solver.traces.length,
    seconds,
  }),
)
if (!solver.solved)
  throw Error("A13 did not complete within the unchanged 120-second budget")
const lengths = pairLengthReports(input, solver.traces)
const coupling = pairCouplingReports(input, solver.traces)
const drc = validateRoutedCopperDrc({
  inputSrj: input as Parameters<typeof validateRoutedCopperDrc>[0]["inputSrj"],
  routedSrj: { ...input, traces: solver.traces } as Parameters<
    typeof validateRoutedCopperDrc
  >[0]["routedSrj"],
  clearance: input.minTraceToPadEdgeClearance,
})
if (
  solver.traces.length !== input.connections.length ||
  lengths.some((pair) => !pair.matched) ||
  coupling.some((pair) => !pair.matched) ||
  drc.issues.length
)
  throw Error(
    "A13 completed copper did not pass connectivity, skew, coupling and clearance",
  )
const graphics = new BusLanesSolver({
  ...input,
  traces: solver.traces,
}).visualize()
graphics.points = []
graphics.texts = [
  {
    x: -12,
    y: 19,
    text: "A13: 94/94 bus signals; 6/6 pair skew and coupling limits",
    fontSize: 0.55,
    color: "#152d4a",
    anchorSide: "bottom_left",
  },
]
writeFileSync(
  new URL("./board.snap.svg", import.meta.url),
  getSvgFromGraphicsObject(graphics, { includeTextLabels: false }),
)
console.log(
  JSON.stringify({
    pairLengths: lengths,
    pairCoupling: coupling,
    physicalFindings: drc.issues.length,
  }),
)
