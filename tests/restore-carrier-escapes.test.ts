import { expect, test } from "bun:test"
import { restoreCarrierEscapes } from "../lib/restore-carrier-escapes"
import type { ConnectionName, SimpleRouteJson } from "../lib/types"

test("recover a narrow BGA escape without shrinking the adjacent wide lane", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.089,
    minViaPadDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.089,
    minViaHoleEdgeToViaHoleEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -3, maxY: 3 },
    connections: [],
    obstacles: [],
  }
  const targets = new Map<ConnectionName, string>()
  for (const [name, y, width] of [
    ["ADDR", 0, 0.121],
    ["DQ", 0.5, 0.089],
  ] as const) {
    targets.set(name, "inner2")
    input.connections.push({
      name,
      nominalTraceWidth: width,
      pointsToConnect: [
        { x: -2, y, layer: "top" },
        { x: 2, y, layer: "top" },
      ],
    })
    for (const [componentId, x] of [
      ["U1", -2],
      ["U2", 2],
    ] as const) {
      input.obstacles.push({
        componentId,
        shape: "circle",
        center: { x, y },
        width: 0.23,
        height: 0.23,
        layers: ["top"],
        connectedTo: [name],
      })
    }
  }
  const original = { connections: input.connections, escapes: [] }
  const search = restoreCarrierEscapes({ input, original, targets })
  let step = search.next()
  while (!step.done) step = search.next()
  expect(step.value.escapes).toHaveLength(4)
  for (const escape of step.value.escapes) {
    const wires = escape.route.filter((p) => p.route_type === "wire")
    expect(wires.at(-1)?.layer).toBe("inner2")
    const connection = input.connections.find(
      (c) => c.name === escape.connection_name,
    )!
    expect(wires.every((p) => p.width === connection.nominalTraceWidth)).toBe(
      true,
    )
    expect(escape.route.filter((p) => p.route_type === "via")).toHaveLength(1)
  }
  expect(original.escapes).toEqual([])
})
