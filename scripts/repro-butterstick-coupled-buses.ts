import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  BusLanesPipelineSolver,
  type BusLanesPipelineOptions,
  type SimpleRouteJson,
} from "../lib"

const { input, options } = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL(
        "../repros/butterstick-coupled-buses/input.json.gz",
        import.meta.url,
      ),
    ),
  ).toString(),
) as { input: SimpleRouteJson; options: BusLanesPipelineOptions }
const solver = new BusLanesPipelineSolver(input, {
  ...options,
  maxRoutingTimeMs: 120_000,
})
solver.solve()
console.log({ solved: solver.solved, error: solver.error })
if (!solver.solved) process.exitCode = 1
