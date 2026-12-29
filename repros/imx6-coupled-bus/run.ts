import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { createHash } from "node:crypto"
import {
  BusLanesPipelineSolver,
  busLengthReports,
  pairLengthReports,
  type BusLanesPipelineOptions,
  type SimpleRouteJson,
} from "../../lib"
import { pairCouplingReports } from "../../lib/pair-coupling"
import provenance from "./provenance.json"

const raw = gunzipSync(
  readFileSync(new URL("constructor.json.gz", import.meta.url)),
)
if (createHash("sha256").update(raw).digest("hex") !== provenance.sha256)
  throw Error("Captured Core input hash mismatch")
const [input, options]: [SimpleRouteJson, BusLanesPipelineOptions] = JSON.parse(
  raw.toString(),
)
const solver = new BusLanesPipelineSolver(input, options)
const started = performance.now()
while (
  !solver.solved &&
  !solver.failed &&
  performance.now() - started < 120_000
)
  solver.step()
if (!solver.solved)
  throw Error(solver.error ?? "Core's 120 second routing budget exhausted")
const traces = solver.getOutput().traces
const names = new Set(traces.map((trace) => trace.connection_name))
if (!input.connections.every((connection) => names.has(connection.name)))
  throw Error("A requested bus path is missing")
const lengths = [
  ...busLengthReports(input, traces),
  ...pairLengthReports(input, traces),
]
const coupling = pairCouplingReports(input, traces)
if (
  lengths.some(
    (report) =>
      !report.aboveMinimumLength ||
      !report.withinLengthLimit ||
      (report.toleranceMm !== null && !report.matched),
  ) ||
  coupling.some((report) => !report.matched)
)
  throw Error("A requested length or coupling constraint failed")
console.log(
  JSON.stringify(
    {
      paths: traces.length,
      milliseconds: performance.now() - started,
      lengths,
      coupling,
    },
    null,
    2,
  ),
)
