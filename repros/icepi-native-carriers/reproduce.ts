import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../../tests/fixtures/expect-completed-routing"

const input: SimpleRouteJson = JSON.parse(
  gunzipSync(
    new Uint8Array(
      readFileSync(new URL("./input.srj.json.gz", import.meta.url)),
    ),
  ).toString(),
)
const solver = new BusLanesPipelineSolver(input)
solver.solve()
expectCompletedRouting(solver, input)
console.log({
  solved: solver.solved,
  requested: input.connections.length,
  traces: solver.traces.length,
  iterations: solver.iterations,
})
