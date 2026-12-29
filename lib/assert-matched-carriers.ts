import { pairCouplingReports } from "./pair-coupling"
import { busLengthReports, pairLengthReports } from "./route-lengths"
import type { SimpleRouteJson, Trace } from "./types"

/** Audit the final paths, including both escapes and any last pair trim. */
export function assertMatchedCarriers(
  input: SimpleRouteJson,
  traces: Trace[],
): void {
  const required = new Set(input.connections.map((c) => c.name))
  for (const trace of traces) {
    if (!trace.connection_name || !required.delete(trace.connection_name))
      throw Error("Unexpected or duplicate bus path " + trace.connection_name)
  }
  if (required.size)
    throw Error("Missing bus paths " + [...required].join(", "))
  const lengths = [
    ...busLengthReports(input, traces),
    ...pairLengthReports(input, traces),
  ]
  for (const report of lengths) {
    if (!report.aboveMinimumLength || !report.withinLengthLimit)
      throw Error("Length outside bounds on " + report.busId)
    if (report.toleranceMm !== null && !report.matched)
      throw Error("Length skew exceeds limit on " + report.busId)
  }
  for (const pair of pairCouplingReports(input, traces)) {
    if (!pair.matched)
      throw Error("Differential carrier exceeds uncoupled length")
  }
}
