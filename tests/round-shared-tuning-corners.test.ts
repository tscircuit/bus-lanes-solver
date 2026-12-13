import { expect, test } from "bun:test"
import { offsetPath } from "../lib/coupled-pair-routing"
import { pairCouplingReports } from "../lib/pair-coupling"
import { roundSharedTuningCorners } from "../lib/round-shared-tuning-corners"
import { routeAnglesAreConventional } from "../lib/route-angle-validation"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("shared tuning bends preserve pair spacing through their corners", () => {
  const width = 0.12
  const gap = 0.119
  const centerline = [
    { x: 0, y: 0 },
    { x: 0, y: 2 },
    { x: 0.18, y: 2.18 },
    { x: 1.82, y: 2.18 },
    { x: 2, y: 2.36 },
    { x: 2, y: 5.64 },
    { x: 1.82, y: 5.82 },
    { x: 0.18, y: 5.82 },
    { x: 0, y: 6 },
    { x: 0, y: 8 },
  ]
  const rounded = roundSharedTuningCorners({
    points: centerline,
    spacing: width + gap,
    width,
    clearance: gap,
  })
  const traces: Trace[] = ["positive", "negative"].map(
    (name, index): Trace => ({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      coupledSection: [0, rounded.points.length - 1],
      curvedSegments: rounded.curvedSegments,
      route: offsetPath(
        rounded.points,
        ((index * 2 - 1) * (width + gap)) / 2,
      ).map((point) => ({
        ...point,
        route_type: "wire",
        layer: "top",
        width,
      })),
    }),
  )
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: width,
    bounds: { minX: -2, maxX: 4, minY: -2, maxY: 10 },
    connections: [],
    obstacles: [],
    differentialPairs: [
      {
        connectionNames: ["positive", "negative"],
        lengthTolerance: 0.01,
        traceGap: gap,
        maxUncoupledLength: 0.05,
      },
    ],
  }
  expect(rounded.points[0]).toEqual(centerline[0])
  expect(rounded.points.at(-1)).toEqual(centerline.at(-1))
  expect(pairCouplingReports(input, traces)[0].matched).toBe(true)
  expect(routeAnglesAreConventional(traces)).toBe(true)
})
