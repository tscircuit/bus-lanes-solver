import { describe, expect, test } from "bun:test"
import { coalesceSharedRuns } from "../lib/coalesce-shared-runs"
import type { Trace } from "../lib/types"

describe("coalesceSharedRuns preservation guards", () => {
  test("preserves collinear via and layer-transition vertices inside coupledSection", () => {
    const trace: Trace = {
      type: "pcb_trace",
      pcb_trace_id: "t1",
      connection_name: "SIG_P",
      source_trace_id: "SIG_P",
      coupledSection: [0, 4],
      route: [
        { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
        { route_type: "wire", x: 5, y: 0, width: 0.1, layer: "top" },
        {
          route_type: "via",
          x: 5,
          y: 0,
          from_layer: "top",
          to_layer: "bottom",
        },
        { route_type: "wire", x: 10, y: 0, width: 0.1, layer: "bottom" },
        { route_type: "wire", x: 15, y: 0, width: 0.1, layer: "bottom" },
      ],
    }

    const [result] = coalesceSharedRuns([trace])
    expect(result.route.some((point) => point.route_type === "via")).toBe(true)
    expect(result.route).toHaveLength(5)

    const directViaTrace: Trace = {
      type: "pcb_trace",
      pcb_trace_id: "t1b",
      connection_name: "SIG_P2",
      source_trace_id: "SIG_P2",
      coupledSection: [0, 2],
      route: [
        { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
        {
          route_type: "via",
          x: 5,
          y: 0,
          from_layer: "top",
          to_layer: "bottom",
        },
        { route_type: "wire", x: 10, y: 0, width: 0.1, layer: "bottom" },
      ],
    }
    const [directViaResult] = coalesceSharedRuns([directViaTrace])
    expect(directViaResult.route).toHaveLength(3)
    expect(directViaResult.route[1]?.route_type).toBe("via")
  })

  test("preserves collinear width changes inside coupledSection and handles missing coupledSection", () => {
    const widthChangeTrace: Trace = {
      type: "pcb_trace",
      pcb_trace_id: "t2",
      connection_name: "SIG_N",
      source_trace_id: "SIG_N",
      coupledSection: [0, 2],
      route: [
        { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
        { route_type: "wire", x: 5, y: 0, width: 0.2, layer: "top" },
        { route_type: "wire", x: 10, y: 0, width: 0.2, layer: "top" },
      ],
    }

    const [coalesced] = coalesceSharedRuns([widthChangeTrace])
    expect(coalesced.route).toHaveLength(3)

    const uncoupledTrace: Trace = {
      type: "pcb_trace",
      pcb_trace_id: "t3",
      connection_name: "SIG_U",
      source_trace_id: "SIG_U",
      route: [
        { route_type: "wire", x: 0, y: 0, width: 0.1, layer: "top" },
        { route_type: "wire", x: 5, y: 0, width: 0.1, layer: "top" },
      ],
    }
    expect(coalesceSharedRuns([uncoupledTrace])).toEqual([uncoupledTrace])
  })
})
