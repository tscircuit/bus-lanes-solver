import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { tuneSmoothLengths } from "../lib/smooth-length-tuning"
import { VectorScene, fixedCopper } from "../lib/vector-scene"
import { length } from "../lib/geometry"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../lib/types"
function getTuningBankScore({
  scene,
  trace,
}: {
  scene: VectorScene
  trace: Trace
}): number {
  return Number(!scene.pathVisible(trace.route))
}

test("a scored native timing bank can search past wide banks to a clear endpoint pocket", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 31, minY: -5, maxY: 5 },
    connections: [
      {
        name: "D",
        pointsToConnect: [
          { x: 0, y: 0, layer: "inner1" },
          { x: 30, y: 0, layer: "inner1" },
        ],
      },
    ],
    obstacles: [],
    buses: [
      { busId: "DATA", connectionNames: ["D"], minLength: 32, maxLength: 32.1 },
    ],
  }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "carrier",
    connection_name: "D",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "inner1", width: 0.1 },
      { route_type: "wire", x: 30, y: 0, layer: "inner1", width: 0.1 },
    ],
  }
  const occupied: SimpleRouteJson = {
    ...input,
    obstacles: [
      [-5, -0.16],
      [0.16, 5],
    ].map(([lo, hi]) => ({
      type: "rect" as const,
      center: { x: 9.25, y: (lo + hi) / 2 },
      width: 18.5,
      height: hi - lo,
      layers: ["inner1"],
      connectedTo: ["NEIGHBOR"],
    })),
  }
  const before = structuredClone({ input, trace })
  const scene = new VectorScene(
    occupied,
    input.connections[0],
    0.1,
    fixedCopper(occupied),
  )
  const options = {
    maxCandidates: 65536,
    maxScoredCandidates: 128,
    packMeanders: true,
    alignPeriods: true,
    candidateScore: (trace: Trace) => getTuningBankScore({ scene, trace }),
  }
  const limited = tuneSmoothLengths(
    input,
    [trace],
    new Map([["D", 32]]),
    options,
  )
  expect(getTuningBankScore({ scene, trace: limited[0] })).toBe(1)
  const expanded = tuneSmoothLengths(input, [trace], new Map([["D", 32]]), {
    ...options,
    maxScoredCandidates: 2048,
  })
  expect(getTuningBankScore({ scene, trace: expanded[0] })).toBe(0)
  expect(length(expanded[0].route)).toBeCloseTo(32, 6)
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: getFanoutValidationSrj(occupied),
      routedSrj: getFanoutValidationSrj({ ...occupied, traces: expanded }),
    }).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(occupied),
      routedSrj: getFanoutValidationSrj({ ...occupied, traces: expanded }),
      clearance: 0.1,
    }).valid,
  ).toBe(true)
  expect({ input, trace }).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title:
        "1/1 native length-matched route; expanded scoring finds the clear pocket",
      rects: occupied.obstacles.map((o) => ({
        center: o.center,
        width: o.width,
        height: o.height,
        fill: "#bbb",
        stroke: "#999",
      })),
      lines: expanded.map((t) => ({
        points: t.route,
        strokeColor: "#45d",
        strokeWidth: 0.1,
      })),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 30000)
