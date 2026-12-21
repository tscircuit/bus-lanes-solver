import { expect, test } from "bun:test"
import { surfaceBusShortcutCandidates } from "../lib/surface-bus-shortcuts"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("only untimed bus controls can lose their vias on the pad layer", () => {
  const names = [
    "enable",
    "data",
    "strobe_p",
    "strobe_n",
    "other",
    "restricted",
  ]
  const connections = names.map((name, y) => ({
    name,
    pointsToConnect: [0, 8].map((x) => ({ x, y, layer: "top" })),
  }))
  const input: SimpleRouteJson = {
    bounds: { minX: -1, maxX: 9, minY: -1, maxY: 6 },
    obstacles: [],
    layerCount: 2,
    minTraceWidth: 0.12,
    connections,
    buses: [
      {
        busId: "controls",
        connectionNames: names.filter((name) => name !== "other"),
        allowedLayers: ["top", "bottom"],
      },
      {
        busId: "byte",
        connectionNames: ["data", "strobe_p", "strobe_n"],
        maxLengthSkew: 0.5,
      },
      {
        busId: "fixed_layer",
        connectionNames: ["restricted"],
        allowedLayers: ["bottom"],
      },
    ],
    differentialPairs: [
      { connectionNames: ["strobe_p", "strobe_n"], lengthTolerance: 0.1 },
    ],
    layerDepths: { top: 0, bottom: 1.5 },
  }
  const traces: Trace[] = connections.map(({ name }, y) => ({
    type: "pcb_trace",
    connection_name: name,
    pcb_trace_id: name,
    route: [
      { route_type: "wire", x: 0, y, layer: "top", width: 0.12 },
      { route_type: "wire", x: 1, y, layer: "top", width: 0.12 },
      { route_type: "via", x: 1, y, from_layer: "top", to_layer: "bottom" },
      { route_type: "wire", x: 1, y, layer: "bottom", width: 0.12 },
      { route_type: "wire", x: 7, y, layer: "bottom", width: 0.12 },
      { route_type: "via", x: 7, y, from_layer: "bottom", to_layer: "top" },
      { route_type: "wire", x: 7, y, layer: "top", width: 0.12 },
      { route_type: "wire", x: 8, y, layer: "top", width: 0.12 },
    ],
  }))
  const search = surfaceBusShortcutCandidates(
    { native: input, pending: input, retained: [], traces, escapes: [] },
    { pass: "pad_layer" },
  )
  let step = search.next()
  while (!step.done) step = search.next()
  const result = step.value.at(-1)!.traces
  expect(
    result[0].route.every((p) => p.route_type === "wire" && p.layer === "top"),
  ).toBe(true)
  expect(result.slice(1)).toEqual(traces.slice(1))
})
