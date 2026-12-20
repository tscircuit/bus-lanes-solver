import { readFileSync } from "node:fs"
import { join } from "node:path"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type Bus,
  type SimpleRouteJson,
} from "../../lib"
import { expectCompletedRouting } from "../../tests/fixtures/expect-completed-routing"
import sample20 from "../../tests/fixtures/srj13-20/buses.json"
import sample44 from "../../tests/fixtures/srj13-44/buses.json"
import sample48 from "../../tests/fixtures/srj13-48/buses.json"

// dataset-srj13@9f15a6d contains the whole request but no bus declarations.
// Reuse just the ordered membership from the existing bus repros.
function getBuses(sample: string): Bus[] {
  if (sample === "20") return sample20
  if (sample === "44") return sample44
  if (sample === "48") return sample48
  if (sample !== "42" && sample !== "46")
    throw Error("Expected example 20, 42, 44, 46 or 48")
  const fixture = sample === "42" ? "srj13-42-j3-u1" : "srj13-46-j1-u1"
  const file = join(
    import.meta.dir,
    "../../tests/fixtures",
    fixture,
    "input.srj.json.gz",
  )
  return JSON.parse(gunzipSync(readFileSync(file)).toString()).buses
}

const [dataset, sample] = Bun.argv.slice(2)
if (!dataset || !sample)
  throw Error("Pass the dataset-srj13 directory and example number")
const buses = getBuses(sample)
const board: SimpleRouteJson = await Bun.file(
  join(dataset, "dataset-dist", `example-${sample}.json`),
).json()
const input = { ...board, buses }
const solver = new BusLanesPipelineSolver(input)
solver.solve()
expectCompletedRouting(solver, input)
const members = new Set(buses.flatMap((bus) => bus.connectionNames))
const lanes = solver.traces.filter(
  (t) => t.connection_name && members.has(t.connection_name),
)
if (
  lanes.length !== members.size ||
  new Set(lanes.map((t) => t.connection_name)).size !== members.size
)
  throw Error("Missing bus conductor")
for (const lane of lanes) {
  if (lane.route.filter((p) => p.route_type === "via").length !== 2)
    throw Error("Expected one layer change and return")
}
const graphics = new BusLanesSolver(solver.getOutput()).visualize()
graphics.points = []
for (const circle of graphics.circles ?? []) {
  if (circle.fill === "transparent") circle.fill = "#db2777"
}
const svg = getSvgFromGraphicsObject(graphics, {
  backgroundColor: "white",
  includeTextLabels: false,
  svgWidth: 1800,
  svgHeight: 1200,
})
console.log({
  sample,
  connections: board.connections.length,
  buses: buses.length,
  lanes: lanes.length,
  iterations: solver.iterations,
})
await Bun.write(join(import.meta.dir, `example-${sample}.snap.svg`), svg)
