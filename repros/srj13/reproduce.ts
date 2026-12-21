import { expect } from "bun:test"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import type { Bus } from "../../lib/types"
import { expectCompletedRouting } from "../../tests/fixtures/expect-completed-routing"

// dataset-srj13@9f15a6d has no bus declarations. Select the requested
// signals explicitly and keep the complete board geometry for every run.
const sample = process.argv[2]
const directory = import.meta.dir
const file = Bun.file(
  `${directory}/../../tests/fixtures/srj13-${sample}/example-${sample}.json.gz`,
)
const board: SimpleRouteJson = JSON.parse(
  gunzipSync(await file.bytes()).toString(),
)
const buses: Bus[] = await Bun.file(`${directory}/${sample}-buses.json`).json()
const names = new Set(buses.flatMap((bus) => bus.connectionNames))
const input = {
  ...board,
  buses,
  connections: board.connections.filter((c) => names.has(c.name)),
}
const solver = new BusLanesPipelineSolver(input)
solver.solve()
expectCompletedRouting(solver, input)
expect(solver.traces.map((t) => t.connection_name).sort()).toEqual(
  [...names].sort(),
)
for (const trace of solver.traces) {
  expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
}
const graphics = new BusLanesSolver(solver.getOutput()).visualize()
graphics.points = []
graphics.title = `SRJ13 example ${sample} · ${buses.length} buses · ${names.size} signals`
const svg = getSvgFromGraphicsObject(graphics, {
  backgroundColor: "white",
  includeTextLabels: false,
  svgWidth: 2000,
  svgHeight: 1660,
})
await Bun.write(`${directory}/${sample}.snap.svg`, svg)
console.log(graphics.title, solver.iterations, "iterations")
