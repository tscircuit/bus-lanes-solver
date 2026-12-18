import { expect, test } from "bun:test"
import { sharedPairSpacingReports } from "../lib/shared-pair-spacing"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

const input: SimpleRouteJson = {
  layerCount: 2,
  minTraceWidth: 0.1,
  bounds: { minX: -3, maxX: 3, minY: -3, maxY: 3 },
  connections: [],
  obstacles: [],
  differentialPairs: [
    { connectionNames: ["P", "N"], lengthTolerance: 0.1, traceGap: 0.12 },
  ],
}

function rail(connection_name: string, y: number): Trace {
  return {
    type: "pcb_trace",
    pcb_trace_id: connection_name,
    connection_name,
    coupledSection: [1, 2],
    route: [-2, -1, 1, 2].map(
      (x): Wire => ({
        route_type: "wire",
        x,
        y,
        width: 0.1,
        layer: "top",
      }),
    ),
  }
}

test("repeated spacing measurements follow mutable copper and rules without sharing reports", (): void => {
  const request = structuredClone(input)
  const traces = [rail("P", 0), rail("N", 0.22)]
  const original = sharedPairSpacingReports(request, traces)
  expect(original[0].matched).toBe(true)
  original[0].sharedCopperMm![0] = 999
  original[0].maxEdgeGapMm = 999
  expect(sharedPairSpacingReports(request, traces)).toEqual(
    sharedPairSpacingReports(structuredClone(request), traces),
  )

  // Copper outside the declared shared section still contributes to the
  // nearest-mate measurement and must participate in cache invalidation.
  traces[1].route[0].y = 0
  expect(sharedPairSpacingReports(request, traces)).toEqual(
    sharedPairSpacingReports(structuredClone(request), traces),
  )
  traces[1].route[1].y = 0.6
  expect(sharedPairSpacingReports(request, traces)[0].matched).toBe(false)
  expect(sharedPairSpacingReports(request, traces)).toEqual(
    sharedPairSpacingReports(structuredClone(request), traces),
  )

  request.differentialPairs![0].traceGap = 0.8
  expect(sharedPairSpacingReports(request, traces)[0].matched).toBe(true)
  traces[1].coupledSection = [2, 3]
  expect(sharedPairSpacingReports(request, traces)).toEqual(
    sharedPairSpacingReports(structuredClone(request), traces),
  )
  const wire = traces[1].route[2]
  if (wire.route_type !== "wire") throw Error("Expected a wire fixture")
  wire.layer = "bottom"
  expect(sharedPairSpacingReports(request, traces)[0].matched).toBe(false)
  expect(sharedPairSpacingReports(request, traces)).toEqual(
    sharedPairSpacingReports(structuredClone(request), traces),
  )
})
