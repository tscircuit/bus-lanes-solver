import { expect, test } from "bun:test"
import { length, segmentDistance } from "../lib/geometry"
import {
  IncompleteLengthTuningError,
  tuneSmoothLengths,
} from "../lib/smooth-length-tuning"
import { tuneLengthsWithDisplacement } from "../lib/tune-lengths-with-displacement"
import type { Point, SimpleRouteJson, Trace } from "../lib/types"

/** Three 4 mm lanes at the minimum 0.2 mm pitch; the middle one has no room
 * on either side for a tuning pattern. Board mm, +X right, +Y up. */
function packedLanes(): { input: SimpleRouteJson; traces: Trace[] } {
  const names = ["UPPER", "MIDDLE", "LOWER"]
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 5, minY: -3, maxY: 3 },
    obstacles: [],
    connections: names.map((name, index) => ({
      name,
      pointsToConnect: [
        { x: 0, y: 0.2 - 0.2 * index, layer: "top" },
        { x: 4, y: 0.2 - 0.2 * index, layer: "top" },
      ],
    })),
  }
  const traces: Trace[] = names.map((name, index) => ({
    type: "pcb_trace",
    pcb_trace_id: name,
    connection_name: name,
    route: [0, 4].map((x) => ({
      x,
      y: 0.2 - 0.2 * index,
      route_type: "wire",
      layer: "top",
      width: 0.1,
    })),
  }))
  return { input, traces }
}

function minimumSpacing(a: Point[], b: Point[]): number {
  let spacing = Infinity
  for (let i = 1; i < a.length; i++)
    for (let j = 1; j < b.length; j++)
      spacing = Math.min(
        spacing,
        segmentDistance([a[i - 1], a[i]], [b[j - 1], b[j]]),
      )
  return spacing
}

test("displacing length tuning moves an unfinished neighbor to finish an enclosed lane", () => {
  const { input, traces } = packedLanes()
  const targets = new Map(traces.map((trace) => [trace.connection_name!, 5]))
  expect(() => tuneSmoothLengths(input, traces, targets)).toThrow(
    IncompleteLengthTuningError,
  )
  const before = structuredClone(traces)
  const tuned = tuneLengthsWithDisplacement({
    input,
    traces,
    targets,
    terminalLayers: new Map(),
  })
  expect(traces).toEqual(before)
  for (const [index, trace] of tuned.entries()) {
    expect(trace.connection_name).toBe(traces[index].connection_name)
    expect(length(trace.route)).toBeCloseTo(5, 6)
    expect(trace.route[0]).toMatchObject(traces[index].route[0])
    expect(trace.route.at(-1)).toMatchObject(traces[index].route.at(-1)!)
    expect(
      trace.route.every(
        (point) => point.route_type === "wire" && point.layer === "top",
      ),
    ).toBe(true)
  }
  for (let a = 0; a < tuned.length; a++)
    for (let b = 0; b < a; b++)
      expect(
        minimumSpacing(tuned[a].route, tuned[b].route),
      ).toBeGreaterThanOrEqual(0.2 - 1e-6)
})
