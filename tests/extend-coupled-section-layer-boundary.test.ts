import { expect, test } from "bun:test"
import { extendCoupledSectionEnds } from "../lib/extend-coupled-section"
import { length } from "../lib/geometry"
import type { Trace } from "../lib/types"

test("paired section stops at dogbone vias and preserves surface pad handoffs", () => {
  const traces: Trace[] = [0, 0.22].map((x, i) => ({
    type: "pcb_trace",
    pcb_trace_id: `pair_${i}`,
    connection_name: `pair_${i}`,
    coupledSection: [0, 1],
    route: [
      { route_type: "wire", x, y: 0, width: 0.1, layer: "inner1" },
      { route_type: "wire", x, y: 2, width: 0.1, layer: "inner1" },
      { route_type: "wire", x, y: 4, width: 0.1, layer: "inner1" },
      {
        route_type: "via",
        x,
        y: 4,
        from_layer: "inner1",
        to_layer: "top",
        via_diameter: 0.3,
        via_hole_diameter: 0.15,
      },
      { route_type: "wire", x, y: 4, width: 0.1, layer: "top" },
      { route_type: "wire", x, y: 6, width: 0.1, layer: "top" },
    ],
  }))

  const extended = extendCoupledSectionEnds(traces)
  for (let i = 0; i < 2; i++) {
    const trace = extended[i]
    const inputTrace = traces[i]
    expect(trace?.route).toHaveLength(5)
    expect(trace?.route[1]).toMatchObject({
      route_type: "wire",
      y: 4,
      layer: "inner1",
    })
    expect(
      trace?.route.filter((point) => point.route_type === "via"),
    ).toHaveLength(1)
    expect(trace?.route.at(-1)).toMatchObject({
      route_type: "wire",
      y: 6,
      layer: "top",
    })
    expect(length(trace?.route ?? [])).toBeCloseTo(
      length(inputTrace?.route ?? []),
      10,
    )
  }
})

test("paired section does not cross immediate via at coupled end", () => {
  const traces: Trace[] = [0, 0.22].map((x, i) => ({
    type: "pcb_trace",
    pcb_trace_id: `imm_${i}`,
    connection_name: `imm_${i}`,
    coupledSection: [0, 1],
    route: [
      { route_type: "wire", x, y: 0, width: 0.1, layer: "inner1" },
      { route_type: "wire", x, y: 2, width: 0.1, layer: "inner1" },
      {
        route_type: "via",
        x,
        y: 2,
        from_layer: "inner1",
        to_layer: "top",
        via_diameter: 0.3,
        via_hole_diameter: 0.15,
      },
      { route_type: "wire", x, y: 2, width: 0.1, layer: "top" },
      { route_type: "wire", x, y: 4, width: 0.1, layer: "top" },
    ],
  }))

  const extended = extendCoupledSectionEnds(traces)
  expect(extended).toEqual(traces)
})
