import { expect, test } from "bun:test"
import { compactEnvelopeCandidate } from "../lib/compact-envelope"
import { busLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("compaction keeps the matched margin when a surface detour compensates for vias", () => {
  const input: SimpleRouteJson = {
    bounds: { minX: -2, minY: -3, maxX: 14, maxY: 6 },
    obstacles: [],
    layerCount: 2,
    minTraceWidth: 0.1,
    layerDepths: { top: 0, bottom: 1.5 },
    connections: [
      {
        name: "data",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top" },
          { x: 12, y: 0, layer: "top" },
        ],
      },
      {
        name: "reference",
        pointsToConnect: [
          { x: 0, y: -1, layer: "bottom" },
          { x: 12, y: -1, layer: "bottom" },
        ],
      },
    ],
    buses: [
      {
        busId: "byte",
        connectionNames: ["data", "reference"],
        maxLengthSkew: 1,
      },
    ],
    traces: [0, 12].map((x) => ({
      type: "pcb_trace",
      pcb_trace_id: "launch_" + x,
      connection_name: "reference",
      route: [
        { route_type: "via", x, y: -1, from_layer: "top", to_layer: "bottom" },
      ],
    })),
  }
  const height = 1.5 + 2 - Math.SQRT2
  const traces: Trace[] = [
    {
      type: "pcb_trace",
      pcb_trace_id: "data",
      connection_name: "data",
      route: [
        [0, 0],
        [2, 0],
        [3, 1],
        [3, height],
        [9, height],
        [9, 1],
        [10, 0],
        [12, 0],
      ].map(([x, y]) => ({
        route_type: "wire",
        x,
        y,
        layer: "top",
        width: 0.1,
      })),
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "reference",
      connection_name: "reference",
      route: [0, 12].map((x) => ({
        route_type: "wire",
        x,
        y: -1,
        layer: "bottom",
        width: 0.1,
      })),
    },
  ]
  // The planar detour must compensate for both 1.5 mm launches.
  const planar = { ...input, layerDepths: undefined }
  expect(busLengthReports(planar, traces)[0].skewMm).toBeCloseTo(3, 6)
  expect(busLengthReports(input, traces)[0].skewMm).toBeCloseTo(0, 6)
  const search = compactEnvelopeCandidate(input, traces, "flexible")
  let step = search.next()
  while (!step.done) step = search.next()
  expect(busLengthReports(planar, step.value)[0].skewMm).toBeCloseTo(3, 6)
  expect(busLengthReports(input, step.value)[0].skewMm).toBeCloseTo(0, 6)
})
