import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import {
  BusLanesPipelineSolver,
  type SimpleRouteJson,
  type Trace,
} from "../lib"
import { busLengthReports } from "../lib/route-lengths"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

/** The layers a lane runs on besides top, where both of its escapes are. */
function getCarrierLayers(lane: Trace): string {
  const layers = new Set<string>()
  for (const point of lane.route)
    if (point.route_type === "wire" && point.layer !== "top")
      layers.add(point.layer)
  return [...layers].join("+")
}

test("matches both H616 data bytes on eight layers", async (): Promise<void> => {
  const { input, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson; circuit: AnyCircuitElement[] }
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(input).toEqual(original)
  expect(input.connections).toHaveLength(22)
  // Copper is only drawn after it passes every acceptance check.
  if (solver.solved) expectCompletedRouting(solver, original)

  const traces = solver.solved ? solver.traces : []
  // Legs in the pair's declared order, so the note does not depend on the
  // order the solver returns its traces in.
  const strobePairLayers = (input.differentialPairs ?? []).map((pair) =>
    pair.connectionNames.flatMap((connectionName) =>
      traces
        .filter((trace) => trace.connection_name === connectionName)
        .map(getCarrierLayers),
    ),
  )
  const bytesInsideBound = busLengthReports(input, traces).map((report) =>
    report.skewMm !== null &&
    report.toleranceMm !== null &&
    report.skewMm <= report.toleranceMm
      ? "yes"
      : "no",
  )
  // The failed baseline shows the native pads and no candidate copper.
  await expectEightLayerDdrSnapshot({
    circuit,
    traces,
    notes: [
      solver.solved
        ? "22/22 data lanes routed; DRC passed"
        : "FAILED: 0/22 data lanes accepted: insufficient tuning clearance",
      `DQS pair layers: ${strobePairLayers.map((layers) => layers.join(" / ")).join(", ")}. Bytes strictly within 0.8 mm: ${bytesInsideBound.join(", ")}`,
    ],
    testPath: import.meta.path,
  })
  expect(solver.solved).toBe(true)
  // Both strobe pairs are routed, and each leg runs on exactly one carrier
  // layer: not on top alone and not on several joined with "+".
  expect(strobePairLayers).toHaveLength(2)
  for (const legLayers of strobePairLayers) {
    expect(legLayers).toHaveLength(2)
    for (const layer of legLayers) expect(layer).toMatch(/^[^+]+$/)
  }
  // Both legs of a strobe pair travel on the same layer, and a byte stays
  // inside its bound without relying on a comparison tolerance.
  for (const [positiveLayers, negativeLayers] of strobePairLayers)
    expect(positiveLayers).toBe(negativeLayers)
  expect(bytesInsideBound).toEqual(["yes", "yes"])
}, 900_000)
