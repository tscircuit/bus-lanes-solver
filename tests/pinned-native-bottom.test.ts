import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import { traceStaysInsideOutline } from "../lib/board-outline"
import { pinnedNativeBusesEligible } from "../lib/route-pinned-native-buses"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import type { SimpleRouteJson } from "../lib/types"

test("pinned native buses route on bottom with full through vias around a concave recess", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minBoardEdgeClearance: 0.15,
    bounds: { minX: -5, maxX: 5, minY: -3, maxY: 3 },
    outline: [
      { x: -5, y: -3 },
      { x: 5, y: -3 },
      { x: 5, y: 3 },
      { x: 0.4, y: 3 },
      { x: 0.4, y: 0.3 },
      { x: -0.4, y: 0.3 },
      { x: -0.4, y: 3 },
      { x: -5, y: 3 },
    ],
    connections: [-0.8, 0.8].map((y, i) => ({
      name: `DATA${i}`,
      pointsToConnect: [
        { x: -3, y, layer: "top" },
        { x: 3, y, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "DATA",
        connectionNames: ["DATA0", "DATA1"],
        allowedLayers: ["bottom"],
        minLength: 6,
        maxLength: 9,
        maxLengthSkew: 3,
      },
    ],
    obstacles: [-3, 3].flatMap((x, i) =>
      [-0.8, 0.8].flatMap((y, j) =>
        [0, 0.8].map((offset, k) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: x + (i ? 1 : -1) * offset, y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: k === 0 ? [`DATA${j}`] : [],
        })),
      ),
    ),
  }
  const original = structuredClone(input)
  expect(pinnedNativeBusesEligible(input)).toBe(true)
  const solver = new BusLanesPipelineSolver(input)
  expect(solver.phase).toBe("native_group_escapes")
  solver.solve()
  expectCompletedRouting(solver, original)
  for (const trace of solver.traces) {
    expect(traceStaysInsideOutline(input, trace)).toBe(true)
    expect(
      trace.route.some(
        (point) => point.route_type === "wire" && point.layer === "bottom",
      ),
    ).toBe(true)
    expect(
      trace.route.filter((point) => point.route_type === "via"),
    ).toHaveLength(2)
  }
  expect(input).toEqual(original)
}, 30000)
