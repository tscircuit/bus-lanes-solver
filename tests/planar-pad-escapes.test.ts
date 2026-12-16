import { expect, test } from "bun:test"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../lib"
import { preferPlanarPadEscapes } from "../lib/prefer-planar-pad-escapes"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

// The pad fields favor an inner layer by density. The facing pads have a
// clear top-layer channel even though the other pads surround the packages.
function fixture({ name = "data", offset = 3, y = 0 } = {}): SimpleRouteJson {
  const terminals = [-offset, offset].map((x) => ({ x, y, layer: "top" }))
  return {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -7, maxX: 7, minY: -5, maxY: 5 },
    connections: [{ name, pointsToConnect: terminals }],
    buses: [
      {
        busId: "D",
        connectionNames: [name],
        allowedLayers: ["top", "inner1"],
      },
    ],
    obstacles: terminals.flatMap(({ x }, index) =>
      Array.from({ length: 9 }, (_, i) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: "U" + index,
        center: {
          x: x + Math.sign(x) * (i % 3) * 0.8,
          y: y + Math.floor(i / 3) * 0.8,
        },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: i === 0 ? [name] : [],
      })),
    ),
  }
}

test("a clear pad layer avoids both dogbones before lane routing", () => {
  const input = fixture()
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, original)
  expect(solver.stats.dogbones).toBe(0)
  expect(
    solver.traces[0].route.every(
      (p) => p.route_type === "wire" && p.layer === "top",
    ),
  ).toBe(true)
  expect(input).toEqual(original)
})

test("a blocked pad layer still gets both terminal vias", () => {
  const input = fixture()
  input.obstacles.push({
    type: "rect",
    center: { x: 0, y: 0 },
    width: 0.5,
    height: 10,
    layers: ["top"],
    connectedTo: [],
  })
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(
    solver.traces[0].route.filter((p) => p.route_type === "via"),
  ).toHaveLength(2)
})

test("an explicit layer preference or restriction takes precedence", () => {
  const input = fixture()
  const targets = new Map([["data", "inner1"]])
  const bus = input.buses![0]
  bus.preferredLayer = "inner1"
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("data")).toBe("inner1")
  delete bus.preferredLayer
  bus.allowedLayers = ["inner1"]
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("data")).toBe("inner1")
})

test("only the shortest eligible lane uses an idle pad layer", () => {
  const input = fixture()
  const other = fixture({ name: "longer", offset: 4, y: -3 })
  const longer = other.connections[0]
  input.connections.unshift(longer)
  input.obstacles.push(...other.obstacles)
  input.buses![0].connectionNames.unshift(longer.name)
  const targets = new Map([
    ["longer", "inner1"],
    ["data", "inner1"],
  ])
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("longer")).toBe("inner1")
  expect(targets.get("data")).toBe("top")
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("longer")).toBe("inner1")
  input.differentialPairs = [
    { connectionNames: ["longer", "data"], lengthTolerance: 0.1 },
  ]
  targets.set("data", "inner1")
  preferPlanarPadEscapes(input, targets)
  expect([...targets.values()]).toEqual(["inner1", "inner1"])
})
