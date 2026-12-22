import { expect, test } from "bun:test"
import { branchAccess } from "../lib/branch-access"
import type { SimpleRouteJson } from "../lib/types"

test("reserving a later tap does not add it to the requested bus", () => {
  const a = { x: 0, y: 0, layer: "top", pcb_port_id: "a" }
  const b = { x: 6, y: 0, layer: "top", pcb_port_id: "b" }
  const tap = { x: 2, y: 2, layer: "bottom", pcb_port_id: "tap" }
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    bounds: { minX: -1, minY: -1, maxX: 7, maxY: 3 },
    obstacles: [],
    connections: [
      { name: "dqs_path", netConnectionName: "dqs", pointsToConnect: [a, b] },
    ],
    pendingRoutingAccess: [
      { connections: [{ name: "dqs", pointsToConnect: [{ ...b }, tap] }] },
    ],
  }
  const before = structuredClone(input)
  const demands = branchAccess({
    input,
    connections: input.connections,
    references: [],
    width: input.minTraceWidth,
  })
  expect(demands).toEqual([
    { connection: before.connections[0], pending: [tap] },
  ])
  expect(input).toEqual(before)
})
