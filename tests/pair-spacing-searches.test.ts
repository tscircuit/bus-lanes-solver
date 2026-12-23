import { expect, spyOn, test } from "bun:test"
import { CopperIndex } from "../lib/copper-index"
import { length } from "../lib/geometry"
import { sharedPairSpacingReports } from "../lib/shared-pair-spacing"
import type { Point, Trace } from "../lib/types"

test("pair spacing searches for the nearest copper once per run of samples", () => {
  const width = 0.1
  const stepRadians = Math.PI / 36
  // Around a bend the nearest segment changes within a run.
  const createRail = (name: string, radius: number): Trace => ({
    type: "pcb_trace",
    pcb_trace_id: name,
    connection_name: name,
    coupledSection: [0, 36],
    route: Array.from({ length: 37 }, (_, step) => ({
      route_type: "wire",
      layer: "top",
      width,
      x: radius * Math.cos(step * stepRadians),
      y: radius * Math.sin(step * stepRadians),
    })),
  })
  const rails = [createRail("P", 2), createRail("N", 2.22)]
  const searches = spyOn(CopperIndex.prototype, "distanceToPoint")
  const [report] = sharedPairSpacingReports(
    {
      layerCount: 2,
      minTraceWidth: width,
      bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
      connections: [],
      obstacles: [],
      differentialPairs: [
        { connectionNames: ["P", "N"], lengthTolerance: 1, traceGap: 0.12 },
      ],
    },
    rails,
  )
  const searchCount = searches.mock.calls.length
  searches.mockRestore()

  const samples = rails.reduce(
    (sum, rail) => sum + length(rail.route as Point[]) / 0.002,
    0,
  )
  expect(searchCount).toBeLessThan(samples / 20)
  // The rails are closest along their edges and furthest apart at the corners.
  expect(report.minEdgeGapMm).toBeCloseTo(
    0.22 * Math.cos(stepRadians / 2) - width,
    6,
  )
  expect(report.maxEdgeGapMm).toBeCloseTo(0.22 - width, 4)
})
