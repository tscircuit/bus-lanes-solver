import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../lib"
import { pairCouplingReports } from "../lib/pair-coupling"
import { busLengthReports } from "../lib/route-lengths"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

test("routes both H616 strobe pairs coupled within their uncoupled budget", async (): Promise<void> => {
  const { input, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-coupled-data-bytes.json.gz",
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
  expect(solver.solved).toBe(true)
  expectCompletedRouting(solver, original)

  // Longest uncoupled rail of each strobe pair, in the pairs' declared order.
  const uncoupledLengths = pairCouplingReports(input, solver.traces).map(
    (report) =>
      Math.max(
        ...report.conductors.map((conductor) => conductor.uncoupledLengthMm),
      ),
  )
  expect(uncoupledLengths).toHaveLength(2)
  expect(Math.max(...uncoupledLengths)).toBeLessThanOrEqual(7.5)
  const byteSkews = busLengthReports(input, solver.traces).filter(
    (report) => report.toleranceMm !== null,
  )
  expect(byteSkews).toHaveLength(2)
  for (const report of byteSkews)
    expect(report.skewMm!).toBeLessThanOrEqual(report.toleranceMm!)

  await expectEightLayerDdrSnapshot({
    circuit,
    traces: solver.traces,
    notes: [
      "22/22 data lanes routed; DRC passed",
      `DQS pairs uncoupled ${uncoupledLengths.map((lengthMm) => lengthMm.toFixed(1)).join(" / ")} mm of 7.5 mm. Bytes strictly within 0.8 mm: yes, yes`,
    ],
    testPath: import.meta.path,
    viewport: { minX: -16, maxX: 6, minY: 8, maxY: 21 },
  })
}, 900_000)
