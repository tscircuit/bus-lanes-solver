import { expect, spyOn, test } from "bun:test"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../lib"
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

test("the original allocation preserves access for a later bus", () => {
  const input = fixture()
  const solver = new BusLanesPipelineSolver(input, { hasLaterBusRequest: true })
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.stats.dogbones).toBe(2)
})

test("keep a planar lane for tuning retries only", () => {
  const layers: string[] = []
  const step = spyOn(BusLanesSolver.prototype, "_step").mockImplementation(
    function (this: BusLanesSolver) {
      layers.push(this.input.connections[0].pointsToConnect[0].layer)
      this.failed = true
      this.failureCode =
        layers.length === 1 ? "length_matching_failed" : "no_planar_route"
      this.error = this.failureCode
    },
  )
  try {
    new BusLanesPipelineSolver(fixture()).solve()
    expect(layers.slice(0, 2)).toEqual(["top", "top"])
    expect(layers[2]).toBe("inner1")
    expect(layers.slice(2)).not.toContain("top")
  } finally {
    step.mockRestore()
  }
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

test("a clear data signal stays with its differential strobe bus", () => {
  const input = fixture()
  const names: [string, string] = ["strobe+", "strobe-"]
  for (const [i, name] of names.entries()) {
    const strobe = fixture({ name, offset: 4, y: -2 - i })
    input.connections.push(...strobe.connections)
    input.obstacles.push(
      ...strobe.obstacles.filter((pad) => pad.connectedTo.length),
    )
  }
  input.differentialPairs = [{ connectionNames: names, lengthTolerance: 0.1 }]
  input.buses![0].connectionNames.push(...names)
  const targets = new Map(input.connections.map((c) => [c.name, "inner1"]))
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("data")).toBe("inner1")
})

test("a layer used by a previous stage is not idle", () => {
  const input = fixture()
  input.traces = [
    {
      type: "pcb_trace",
      pcb_trace_id: "previous",
      route: [-3, 3].map((x) => ({
        route_type: "wire",
        x,
        y: -1,
        width: 0.1,
        layer: "top",
      })),
    },
  ]
  const targets = new Map([["data", "inner1"]])
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("data")).toBe("inner1")
  for (const point of input.traces[0].route)
    if (point.route_type === "wire") point.layer = "bottom"
  preferPlanarPadEscapes(input, targets)
  expect(targets.get("data")).toBe("top")
})
