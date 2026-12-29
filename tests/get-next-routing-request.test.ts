import { expect, test } from "bun:test"
import { getNextRoutingRequest } from "../lib/get-next-routing-request"
import { getRoutingRequestKey } from "../lib/get-routing-request-key"
import type {
  Connection,
  PendingRoutingAccess,
  SimpleRouteJson,
  Trace,
} from "../lib/types"

const connection = (name: string, y: number): Connection => ({
  name,
  pointsToConnect: [
    { x: 0, y, layer: "top" },
    { x: 5, y, layer: "top" },
  ],
})

const ownTraces: Trace[] = [
  {
    type: "pcb_trace",
    pcb_trace_id: "current",
    connection_name: "current",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: 5, y: 0, layer: "top", width: 0.1 },
    ],
  },
]

// Board coordinates in mm. The next request routes wider traces with more
// pad clearance; the one after it sets no tolerance of its own.
const nextAccess: PendingRoutingAccess = {
  connections: [connection("next", 1)],
  drcTolerances: {
    minTraceWidth: 0.2,
    minTraceToPadEdgeClearance: 0.15,
    minViaPadDiameter: undefined,
  },
}
const lastAccess: PendingRoutingAccess = {
  connections: [connection("last", 2)],
}
const request: SimpleRouteJson = {
  layerCount: 2,
  minTraceWidth: 0.1,
  minTraceToPadEdgeClearance: 0.1,
  minViaPadDiameter: 0.3,
  bounds: { minX: -1, maxX: 6, minY: -1, maxY: 3 },
  obstacles: [],
  connections: [connection("current", 0)],
  pendingRoutingAccess: [nextAccess, lastAccess],
}

test("the next routing request is planned under its own DRC tolerances", (): void => {
  const planned = getNextRoutingRequest(request, { ownTraces, keepouts: [] })

  expect(planned.connections).toEqual(nextAccess.connections)
  expect(planned.traces).toEqual(ownTraces)
  expect(planned.pendingRoutingAccess).toEqual([lastAccess])
  expect(planned.minTraceWidth).toBe(0.2)
  expect(planned.minTraceToPadEdgeClearance).toBe(0.15)
  // A tolerance the next request leaves unset keeps this request's value.
  expect(planned.minViaPadDiameter).toBe(0.3)

  // The caller sends the next request with those tolerances applied, so a
  // route planned for it carries that request's key.
  const sent: SimpleRouteJson = {
    ...request,
    minTraceWidth: 0.2,
    minTraceToPadEdgeClearance: 0.15,
    connections: nextAccess.connections,
    traces: ownTraces,
    pendingRoutingAccess: [lastAccess],
  }
  const plannedKey = getRoutingRequestKey(planned, {})
  expect(getRoutingRequestKey(sent, {})).toBe(plannedKey)
  expect(getRoutingRequestKey({ ...sent, minTraceWidth: 0.1 }, {})).not.toBe(
    plannedKey,
  )
})
