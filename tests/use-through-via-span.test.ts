import { expect, test } from "bun:test"
import { joinSignalEscapes } from "../lib/join-signal-escapes"
import { traceLength } from "../lib/trace-length"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"
import { useThroughViaSpan } from "../lib/use-through-via-span"

test("a through via can reach the far surface within every owning bus's length and layer bounds", () => {
  const names = [
    "data",
    "restricted",
    "blind",
    "short_bus",
    "unassigned",
    "blocked",
    "longest",
  ]
  const connections = names.map((name, y) => {
    const end = name === "longest" ? 14 : 10
    return {
      name,
      pointsToConnect: [0, end].map((x) => ({ x, y, layer: "top" })),
    }
  })
  const input: SimpleRouteJson = {
    bounds: { minX: -1, maxX: 15, minY: -1, maxY: 9 },
    minTraceWidth: 0.12,
    layerCount: 4,
    layerDepths: { top: 0, inner1: 0.1, inner2: 1.4, bottom: 1.5 },
    connections,
    obstacles: [],
    traces: [
      {
        type: "pcb_trace",
        pcb_trace_id: "fixed",
        connection_name: "fixed",
        route: [3, 8].map((y) => ({
          route_type: "wire",
          x: 5,
          y,
          layer: "bottom",
          width: 0.12,
        })),
      },
    ],
    buses: [
      {
        busId: "byte",
        connectionNames: names.filter((n) => n !== "unassigned"),
        allowedLayers: ["top", "inner1", "bottom"],
        maxLengthSkew: 1,
      },
      {
        busId: "inner",
        connectionNames: ["restricted", "longest"],
        allowedLayers: ["top", "inner1"],
      },
      { busId: "short", connectionNames: ["short_bus"], maxLength: 12 },
    ],
  }
  const traces: Trace[] = []
  const escapes: Trace[] = []
  for (const [y, { name, pointsToConnect }] of connections.entries()) {
    const wire = (x: number, layer: string): Wire => ({
      route_type: "wire",
      x,
      y,
      layer,
      width: 0.12,
    })
    const end = pointsToConnect[1].x
    const route = [wire(1, "inner1"), wire(end - 1, "inner1")]
    traces.push({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      route,
    })
    const layers = ["top", "inner1"]
    if (name !== "blind") layers.push("inner2", "bottom")
    for (const [pad, x] of [
      [0, 1],
      [end, end - 1],
    ]) {
      escapes.push({
        type: "pcb_trace",
        pcb_trace_id: name + x,
        connection_name: name,
        route: [
          wire(pad, "top"),
          wire(x, "top"),
          {
            route_type: "via",
            x,
            y,
            from_layer: "top",
            to_layer: "inner1",
            layers,
          },
          wire(x, "inner1"),
        ],
      })
    }
  }
  const search = useThroughViaSpan({
    native: input,
    pending: input,
    traces,
    escapes,
    retained: [],
  })
  let step = search.next()
  while (!step.done) step = search.next()
  const result = step.value
  const ends = result.escapes.filter((e) => e.connection_name === "data")
  const data = joinSignalEscapes(result.traces[0], ends)
  expect(traceLength(input, data)).toBeCloseTo(13)
  expect(
    data.route.filter((p) => p.route_type === "via").map((p) => p.x),
  ).toEqual([1, 9])
  expect(
    result.pending.connections[0].pointsToConnect.map((p) => p.layer),
  ).toEqual(["bottom", "bottom"])
  expect(result.pending.traces?.[0]).toBe(input.traces![0])
  expect(result.traces.slice(1)).toEqual(traces.slice(1))
  expect(traces[0].route[0]).toMatchObject({ layer: "inner1" })
})
