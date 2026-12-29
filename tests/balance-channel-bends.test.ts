import { expect, test } from "bun:test"
import { balanceChannelBends } from "../lib/balance-channel-bends"
import { length } from "../lib/geometry"
import { fixedCopper } from "../lib/vector-scene"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function wire(x: number, y: number): Wire {
  return { x, y, route_type: "wire", width: 0.1, layer: "top" }
}

test("sliding a bevel preserves both endpoints and respects adjacent copper", (): void => {
  const route = [wire(0, 0), wire(2, 0), wire(4, 2), wire(4, 4)]
  const connection = { name: "DQ", pointsToConnect: [route[0], route[3]] }
  const input: SimpleRouteJson = {
    bounds: { minX: -1, minY: -1, maxX: 10, maxY: 10 },
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    layerCount: 2,
    obstacles: [],
    connections: [connection],
  }
  const reference: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "reference",
    connection_name: "DQS",
    route: [wire(0, 7), wire(6 + Math.SQRT2, 7)],
  }
  const params = { input, connection, route, reference }
  const adjusted = balanceChannelBends({ ...params, copper: [] })
  expect(adjusted).toHaveLength(4)
  expect(adjusted[0]).toEqual(route[0])
  expect(adjusted[3]).toEqual(route[3])
  expect(length(adjusted)).toBeCloseTo(length(reference.route), 9)
  const copper = fixedCopper({
    ...input,
    traces: [{ ...reference, route: [wire(3.5, 0.5), wire(4, 0.5)] }],
  })
  const limited = balanceChannelBends({ ...params, copper })
  expect(length(limited)).toBeGreaterThan(length(route))
  expect(length(limited)).toBeLessThan(length(adjusted))
  expect(route[1]).toEqual(wire(2, 0))
})
