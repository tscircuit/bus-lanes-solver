import { expect, test } from "bun:test"
import { busLengthReports, type SimpleRouteJson, type Trace } from "../lib"
import { matchSmoothLengths } from "../lib/smooth-length-tuning"
import { minimumLengthTargets } from "../lib/route-lengths"

test("the shorter lane compensates for the other lane's two transitions", () => {
  const input: SimpleRouteJson = {
    bounds: { minX: -1, minY: -1, maxX: 12, maxY: 5 },
    layerCount: 4,
    layerDepths: { top: 0, inner1: 0.12, inner2: 1.38, bottom: 1.5 },
    minTraceWidth: 0.1,
    obstacles: [],
    connections: ["DQ", "DQS"].map((name, y) => ({
      name,
      pointsToConnect: [
        { x: 0, y, layer: "top" },
        { x: 10, y, layer: "top" },
      ],
    })),
    buses: [
      { busId: "data", connectionNames: ["DQ", "DQS"], maxLengthSkew: 0.25 },
    ],
  }
  const traces: Trace[] = [
    {
      type: "pcb_trace",
      pcb_trace_id: "data",
      connection_name: "DQ",
      route: [
        { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
        { route_type: "wire", x: 10, y: 0, layer: "top", width: 0.1 },
      ],
    },
    {
      type: "pcb_trace",
      pcb_trace_id: "strobe",
      connection_name: "DQS",
      route: [
        { route_type: "wire", x: 0, y: 1, layer: "top", width: 0.1 },
        { route_type: "wire", x: 1, y: 1, layer: "top", width: 0.1 },
        {
          route_type: "via",
          x: 1,
          y: 1,
          from_layer: "top",
          to_layer: "inner2",
        },
        { route_type: "wire", x: 1, y: 1, layer: "inner2", width: 0.1 },
        { route_type: "wire", x: 9, y: 1, layer: "inner2", width: 0.1 },
        {
          route_type: "via",
          x: 9,
          y: 1,
          from_layer: "inner2",
          to_layer: "top",
        },
        { route_type: "wire", x: 9, y: 1, layer: "top", width: 0.1 },
        { route_type: "wire", x: 10, y: 1, layer: "top", width: 0.1 },
      ],
    },
  ]
  const [report] = busLengthReports(input, traces)
  expect(report.matched).toBe(false)
  expect(report.skewMm).toBeCloseTo(2.76, 8)
  expect(minimumLengthTargets(input, traces).get("DQ")).toBeCloseTo(12.51, 8)
  const planar = { ...input, layerDepths: undefined }
  expect(busLengthReports(planar, traces)[0].skewMm).toBe(0)

  const estimated = { ...planar, estimatedViaLength: 1.6 }
  // Two nominal vias differ by more than twice the tight skew limit.
  // Keep the planar constraint when no length can satisfy both models.
  expect(minimumLengthTargets(estimated, traces).get("DQ")).toBe(10)
  const relaxed = {
    ...estimated,
    buses: input.buses?.map((bus) => ({ ...bus, maxLengthSkew: 2 })),
  }
  expect(minimumLengthTargets(relaxed, traces).get("DQ")).toBeCloseTo(11.2, 8)
  expect(busLengthReports(relaxed, traces)[0].skewMm).toBe(0)
  expect(
    minimumLengthTargets({ ...input, estimatedViaLength: 1.6 }, traces).get(
      "DQ",
    ),
  ).toBeCloseTo(12.51, 8)

  // No tuning space is available on the surface lane.
  const crowded = {
    ...relaxed,
    bounds: { ...input.bounds, minY: -0.12 },
    obstacles: [
      {
        type: "rect" as const,
        center: { x: 5, y: 0.3 },
        width: 12,
        height: 0.2,
        layers: ["top"],
        connectedTo: [],
      },
    ],
  }
  const matched = matchSmoothLengths({
    input: crowded,
    traces,
    targets: minimumLengthTargets(crowded, traces),
    packageOnlyPairTuning: false,
  })
  expect(matched).toEqual(traces)
  expect(busLengthReports(crowded, matched)[0].matched).toBe(true)
})
