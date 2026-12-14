import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type BusLanesPipelineOptions,
  type SimpleRouteJson,
  type Trace,
} from "../../lib"
import { pairCouplingReports } from "../../lib/pair-coupling"
import { busLengthReports, pairLengthReports } from "../../lib/route-lengths"
import { nativeValidationSrj } from "../fixtures/expect-completed-routing"

test("ButterStick branches reuse connected bus copper", async (): Promise<void> => {
  const { input, options, originalInput } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/butterstick-coupled-branches.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as {
    input: SimpleRouteJson & { traces: Trace[] }
    options: BusLanesPipelineOptions
    originalInput: SimpleRouteJson
  }
  const solver = new BusLanesPipelineSolver(input, options)
  solver.solve()
  expect(solver.solved).toBe(true)
  const traces = solver.getOutput().traces!
  const context = {
    inputSrj: nativeValidationSrj(originalInput),
    routedSrj: nativeValidationSrj({ ...originalInput, traces }),
  }
  const connectivity = validateOriginalEndpointConnectivity(context)
  expect(connectivity.valid).toBe(true)
  expect(connectivity.connectedConnectionCount).toBe(
    originalInput.connections.length,
  )
  expect(
    validateRoutedCopperDrc({
      ...context,
      clearance: originalInput.minTraceToPadEdgeClearance!,
      allowBlindAndBuriedVias: false,
    }).issues,
  ).toEqual([])
  expect(traces.slice(0, input.traces.length)).toEqual(input.traces)
  const lengths = [
    ...busLengthReports(originalInput, traces),
    ...pairLengthReports(originalInput, traces),
  ].filter((report) => report.toleranceMm !== null)
  expect(lengths).toHaveLength(8)
  expect(lengths.every((report) => report.matched)).toBe(true)
  const coupling = pairCouplingReports(originalInput, traces)
  expect(coupling).toHaveLength(6)
  expect(coupling.every((report) => report.matched)).toBe(true)
  const graphics = new BusLanesSolver({ ...originalInput, traces }).visualize()
  graphics.title =
    "ButterStick buses: all paths connected; 8 length checks and 6 coupling checks pass"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
