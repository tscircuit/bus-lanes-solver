import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import type { SimpleRouteJson } from "../lib/types"

test("a shared dogbone search preserves each lane's width up to the pads", () => {
  const connections = [0.1, 0.15].map((nominalTraceWidth, index) => ({
    name: `lane${index}`,
    nominalTraceWidth,
    pointsToConnect: [
      { x: 0, y: index * 0.8, layer: "top" },
      { x: 12.8, y: index * 0.8, layer: "top" },
    ],
  }))
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.09,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -3, minY: -3, maxX: 16, maxY: 5 },
    connections,
    buses: [{ busId: "mixed", connectionNames: ["lane0", "lane1"] }],
    obstacles: [],
  }
  for (const { name, pointsToConnect } of connections) {
    for (const [index, { x, y }] of pointsToConnect.entries()) {
      input.obstacles.push({
        componentId: `U${index + 1}`,
        shape: "circle",
        center: { x, y },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [name],
      })
    }
  }

  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.solved).toBe(true)
  for (const { name, nominalTraceWidth } of connections) {
    const trace = solver.traces.find((t) => t.connection_name === name)
    if (!trace) throw Error(`Missing ${name}`)
    const wires = trace.route.filter((p) => p.route_type === "wire")
    expect(wires.map((p) => p.layer)).toContain("inner1")
    expect(wires.map((p) => p.layer)).toContain("top")
    expect(new Set(wires.map((p) => p.width))).toEqual(
      new Set([nominalTraceWidth]),
    )
  }
})
