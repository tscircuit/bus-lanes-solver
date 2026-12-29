import { expect, test } from "bun:test"
import { getRoutingRequestKey } from "../lib/get-routing-request-key"
import type { SimpleRouteJson, Trace } from "../lib/types"

const wire = (name: string, y: number): Trace => ({
  type: "pcb_trace",
  pcb_trace_id: name,
  connection_name: name,
  route: [
    { route_type: "wire", x: 0, y, layer: "top", width: 0.1 },
    { route_type: "wire", x: 5, y, layer: "top", width: 0.1 },
  ],
})

const request: SimpleRouteJson = {
  layerCount: 2,
  minTraceWidth: 0.1,
  bounds: { minX: -1, maxX: 6, minY: -1, maxY: 3 },
  obstacles: [],
  connections: [
    {
      name: "next",
      pointsToConnect: [
        { x: 0, y: 2, layer: "top" },
        { x: 5, y: 2, layer: "top" },
      ],
    },
  ],
  traces: [wire("earlier", 0)],
}

test("a routing request key names the problem, not how it is labelled", (): void => {
  const options = { smoothTuning: true }
  const key = getRoutingRequestKey(request, options)

  // Core relabels the copper it hands back, each request has its own time
  // budget, and a request may carry a route planned for it.
  const relabeled = request.traces!.map((trace) => ({
    ...trace,
    pcb_trace_id: "renamed",
    isFixed: true,
  }))
  expect(
    getRoutingRequestKey(
      {
        ...request,
        traces: relabeled,
        plannedRoute: { requestKey: key, traces: [wire("next", 2)] },
      },
      { ...options, maxRoutingTimeMs: 5_000 },
    ),
  ).toBe(key)

  // The same rules in another order, or a rule left unset, are the same
  // problem.
  const { layerCount, ...otherRules } = request
  expect(
    getRoutingRequestKey(
      { ...otherRules, layerCount, allowedLayers: undefined },
      options,
    ),
  ).toBe(key)

  // Other supplied copper, other solver options or other requests still to
  // come are another problem.
  expect(
    getRoutingRequestKey({ ...request, traces: [wire("earlier", 1)] }, options),
  ).not.toBe(key)
  expect(getRoutingRequestKey(request, { smoothTuning: false })).not.toBe(key)
  expect(
    getRoutingRequestKey(
      { ...request, pendingRoutingAccess: [{ connections: [] }] },
      options,
    ),
  ).not.toBe(key)
})
