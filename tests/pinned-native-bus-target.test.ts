import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import { busLengthReports, pairLengthReports } from "../lib/route-lengths"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import type { SimpleRouteJson } from "../lib/types"

test("a pinned pair uses its named full-copper target inside the original window", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -5, maxX: 5, minY: -4, maxY: 4 },
    connections: ["P", "N"].map((name, i) => ({
      name,
      pointsToConnect: [
        { x: -3, y: i * 0.8 - 0.4, layer: "top" },
        { x: 3, y: i * 0.8 - 0.4, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "PAIR",
        connectionNames: ["P", "N"],
        allowedLayers: ["inner1"],
        minLength: 6,
        maxLength: 12,
        maxLengthSkew: 0.2,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 3,
      },
    ],
    obstacles: [-3, 3].flatMap((cx, i) =>
      [0, 0.8].flatMap((offset) =>
        [-0.4, 0.4].map((y, j) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: cx + (i ? 1 : -1) * offset, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: offset === 0 ? [["P"], ["N"]][j] : [],
        })),
      ),
    ),
  }
  const before = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    singleCarrier: {
      busTargetLengths: { PAIR: 10.5 },
      balanceApproaches: true,
    },
  })
  solver.solve()
  expectCompletedRouting(solver, before)
  const report = busLengthReports(input, solver.traces)[0]
  expect(report.lengths.every((l) => l.totalLengthMm! >= 10.5 - 1e-7)).toBe(
    true,
  )
  expect(report.lengths.every((l) => l.totalLengthMm! <= 10.55 + 1e-7)).toBe(
    true,
  )
  expect(pairLengthReports(input, solver.traces)[0].matched).toBe(true)
  expect(input).toEqual(before)
}, 30_000)
