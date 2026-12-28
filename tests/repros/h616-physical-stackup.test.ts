import { expect, test } from "bun:test"
import { gunzipSync } from "node:zlib"
import {
  BusLanesPipelineSolver,
  type BusLanesPipelineOptions,
  type SimpleRouteJson,
} from "../../lib"
import { busLengthReports } from "../../lib/route-lengths"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("H616 routes all 53 connections within their physical timing limits", async () => {
  const fixture = Bun.file(
    new URL("../fixtures/h616-physical-stackup.json.gz", import.meta.url),
  )
  const [input, options]: [SimpleRouteJson, BusLanesPipelineOptions] =
    JSON.parse(gunzipSync(await fixture.bytes()).toString())
  expect(input.connections).toHaveLength(53)
  expect(input.layerDepths!.top).toBeCloseTo(0.03274, 5)
  expect(input.layerDepths!.inner1).toBeCloseTo(0.15724, 5)
  expect(input.layerDepths!.inner2).toBeCloseTo(1.43744, 5)
  expect(input.layerDepths!.bottom).toBeCloseTo(1.56194, 5)

  const solver = new BusLanesPipelineSolver(input, options)
  solver.solve()
  expectCompletedRouting(solver, input)
  const reports = busLengthReports(input, solver.traces)
  expect(reports).toHaveLength(101)
  const clock = reports.find((report) => report.busId === "CLOCK")!
  expect(clock.toleranceMm).toBe(0.096626)
  expect(clock.skewMm!).toBeLessThanOrEqual(clock.toleranceMm!)
}, 130_000)
