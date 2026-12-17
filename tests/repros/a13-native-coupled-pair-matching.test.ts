import { joinedSignalGeometryIsValid } from "../../lib/joined-signal-geometry"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../../lib"
import { length } from "../../lib/geometry"
import { pairCouplingReports } from "../../lib/pair-coupling"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("bounded A13 pairs retain address-to-clock matching", async () => {
  // Exact Core 6de43d3 A13 request, including future pad access and six pairs.
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("../fixtures/a13-core-coupled-buses.json.gz", import.meta.url),
      ),
    ).toString(),
  )
  const before = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  solver.solve()
  expect(solver.input.obstacles.slice(0, before.obstacles.length)).toEqual(
    before.obstacles,
  )
  expectCompletedRouting(solver, {
    ...before,
    obstacles: solver.input.obstacles,
  })
  expect(input).toEqual(before)
  expect(
    pairCouplingReports(input, solver.traces).every((pair) => pair.matched),
  ).toBe(true)
  expect(
    solver.traces.every((trace) =>
      joinedSignalGeometryIsValid({
        input: solver.input,
        trace,
        smoothTuning: false,
      }),
    ),
  ).toBe(true)
  expect(solver.traces).toHaveLength(94)
  const lengths = new Map(
    solver.traces.map((trace) => [trace.connection_name, length(trace.route)]),
  )
  // Full U100-to-U200 paths include both sides of RN10, R2 and R3.
  // Preserve the original board's 18.616186 mm address-to-clock target.
  const a12 = lengths.get("source_trace_12")! + lengths.get("source_trace_42")!
  const clocks = [
    lengths.get("source_trace_19")! + lengths.get("source_trace_57")!,
    lengths.get("source_trace_20")! + lengths.get("source_trace_58")!,
  ]
  const skew = Math.max(...clocks.map((clock) => Math.abs(a12 - clock)))
  expect(skew).toBeLessThanOrEqual(18.616186)
  const graphics = solver.visualize()
  graphics.title = `A13: 94/94 paths, DRC and coupling passed; A12 to CK ${skew.toFixed(3)} mm / 18.616 mm`
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
}, 300_000)
