import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../lib/bus-lanes-pipeline-solver"
import { pinnedNativeBusesEligible } from "../lib/route-pinned-native-buses"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import type { SimpleRouteJson } from "../lib/types"
test("pinned cohorts fall back to their assigned fanouts when grid nodes miss legal pad vias", async () => {
  const ys = [-0.8, 0.8],
    xs = [-2, 2],
    r = 0.252,
    b = { minX: -4.03, maxX: 4, minY: -3.03, maxY: 3 }
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: b,
    connections: ys.map((y, i) => ({
      name: `D${i}`,
      pointsToConnect: xs.map((x) => ({ x, y, layer: "top" })),
    })),
    buses: ys.map((_, i) => ({
      busId: `BUS${i}`,
      connectionNames: [`D${i}`],
      allowedLayers: [`inner${i + 1}`],
      minLength: 4,
      maxLength: 5,
      maxLengthSkew: 1,
    })),
    obstacles: xs.flatMap((x, i) =>
      ys.map((y, j) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: `U${i}`,
        center: { x, y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [`D${j}`],
      })),
    ),
  }
  const xcuts = [b.minX, -2 - r, -2 + r, 2 - r, 2 + r, b.maxX],
    ycuts = [b.minY, ys[0] - r, ys[0] + r, ys[1] - r, ys[1] + r, b.maxY]
  for (let i = 0; i < xcuts.length - 1; i++)
    for (let j = 0; j < ycuts.length - 1; j++) {
      if ([1, 3].includes(i) && [1, 3].includes(j)) continue
      const [x0, x1, y0, y1] = [xcuts[i], xcuts[i + 1], ycuts[j], ycuts[j + 1]]
      input.obstacles.push({
        type: "rect",
        center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
        width: x1 - x0,
        height: y1 - y0,
        layers: ["bottom"],
        connectedTo: ["OTHER"],
      })
    }
  const before = structuredClone(input)
  expect(pinnedNativeBusesEligible(input)).toBe(true)
  const solver = new BusLanesPipelineSolver(input, {
    singleCarrier: {
      carrierOrder: ["inner2", "inner1"],
      gridStep: 0.1,
      fineGridStep: 0.1,
      maxPasses: 2,
      maxLocalPasses: 2,
      maxExpansionsPerRoute: 100000,
    },
  })
  solver.solve()
  expectCompletedRouting(solver, before)
  expect(solver.traces).toHaveLength(2)
  await expect(
    getSvgFromGraphicsObject({
      title: "2/2 pinned native cohorts; original pad vias retained",
      lines: solver.traces.map((t) => ({
        points: t.route,
        strokeColor: t.connection_name === "D0" ? "#45d" : "#e90",
        strokeWidth: 0.1,
      })),
      circles: solver.traces.flatMap((t) =>
        t.route
          .filter((p) => p.route_type === "via")
          .map((p) => ({
            center: p,
            radius: 0.15,
            fill: "#45d",
            stroke: "#45d",
          })),
      ),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 30000)
