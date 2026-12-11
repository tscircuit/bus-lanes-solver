import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../lib"
import { getEscapeSiteReservations } from "../lib/escape-site-reservations"
import { pairCouplingReports } from "../lib/pair-coupling"
import { busLengthReports } from "../lib/route-lengths"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

// The H616 data-byte request as Core sends it for a board routed in stages:
// the address and clock lanes follow in a later request.
test("routes the H616 data bytes as the first stage of a staged bus", async (): Promise<void> => {
  const { input, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes-without-reservations.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson; circuit: AnyCircuitElement[] }
  expect(input.connections).toHaveLength(22)
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: true,
  })
  solver.solve()
  expect(input).toEqual(original)
  expect(solver.solved).toBe(true)
  // The board allows via-in-pad, so this stage reserves like a joint request.
  const reservations = getEscapeSiteReservations(original)
  expect(reservations).toHaveLength(46)
  expectCompletedRouting(solver, {
    ...original,
    obstacles: [...original.obstacles, ...reservations],
  })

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
      "22/22 data lanes routed; DRC passed; 46 escape via sites reserved",
      `DQS pairs uncoupled ${uncoupledLengths.map((lengthMm) => lengthMm.toFixed(1)).join(" / ")} mm of 7.5 mm. Bytes strictly within 0.8 mm: yes, yes`,
    ],
    testPath: import.meta.path,
    viewport: { minX: -16, maxX: 6, minY: 8, maxY: 21 },
  })
}, 900_000)
