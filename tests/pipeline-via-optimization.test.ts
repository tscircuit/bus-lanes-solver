import { expect, test } from "bun:test"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../lib"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

// Two 3x3 pad fields favor an inner carrier during allocation but leave a
// straight top-layer path between the facing pads.
function fixture(): SimpleRouteJson {
  const terminals = [-3, 3].map((x) => ({ x, y: 0, layer: "top" }))
  return {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -7, maxX: 7, minY: -5, maxY: 5 },
    connections: [{ name: "signal", pointsToConnect: terminals }],
    obstacles: terminals.flatMap(({ x }, index) =>
      Array.from({ length: 9 }, (_, i) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: `U${index + 1}`,
        center: {
          x: x + Math.sign(x) * (i % 3) * 0.8,
          y: Math.floor(i / 3) * 0.8,
        },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: i === 0 ? ["signal"] : [],
      })),
    ),
  }
}

function vias(solver: BusLanesPipelineSolver) {
  return solver.traces[0].route.filter((p) => p.route_type === "via")
}

test("the matched pipeline removes avoidable vias by default and supports opting out", () => {
  const input = fixture()
  const original = structuredClone(input)
  const baseline = new BusLanesPipelineSolver(input, { optimizeVias: false })
  baseline.solve()
  expectCompletedRouting(baseline, original)
  expect(vias(baseline)).toHaveLength(2)

  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, original)
  expect(vias(solver)).toHaveLength(0)
  expect(input).toEqual(original)
})

test("required inner-layer transitions stay in place", () => {
  const input = { ...fixture(), allowedLayers: ["inner1"] }
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(vias(solver)).toHaveLength(2)
  expect(vias(solver)[0].to_layer).toBe("inner1")
})

test("exhausting the via search budget restores the accepted route", () => {
  const input = fixture()
  const solver = new BusLanesPipelineSolver(input)
  while (!solver.solved && !solver.failed && solver.phase !== "optimize_vias")
    solver.step()
  expect(solver.phase).toBe("optimize_vias")
  const accepted = structuredClone(solver.traces)
  solver.MAX_ITERATIONS = solver.iterations + 1
  solver.step()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toEqual(accepted)
  expect(solver.stats.optimizationStoppedEarly).toBe(true)
})
