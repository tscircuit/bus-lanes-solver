import { expect, test } from "bun:test"
import { measureSignalPath } from "../lib/measure-signal-path"
import type { Wire, Trace, SimpleRouteJson } from "../lib/types"

function pin(x: number, layer: string): Wire {
  return { route_type: "wire", x, y: 0, layer, width: 0.1 }
}

test("a tapped through via charges one transition for the traversed span", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    layerDepths: { top: 0, inner1: 0.1, inner2: 0.95, bottom: 1.1 },
    minTraceWidth: 0.1,
    bounds: { minX: -6, minY: -6, maxX: 6, maxY: 6 },
    connections: [],
    obstacles: [],
  }
  const from = pin(0, "top")
  const to = pin(5, "bottom")
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "pair",
    connection_name: "signal",
    route: [
      from,
      pin(2, "top"),
      { route_type: "via", x: 2, y: 0, from_layer: "top", to_layer: "bottom" },
      pin(2, "bottom"),
      to,
    ],
  }
  const delay = {
    psPerMm: { top: 6, inner1: 7, inner2: 7, bottom: 6 },
    viaPsPerMm: 7,
    viaTransitionPs: 8,
  }
  const tap: Trace = {
    ...trace,
    pcb_trace_id: "tap",
    route: [pin(2, "inner1"), pin(3, "inner1")],
  }
  const path = {
    input,
    connectionName: "signal",
    traces: [trace, tap],
    from,
    to,
  }
  expect(measureSignalPath(path)).toBeCloseTo(6.1, 7)
  expect(measureSignalPath({ ...path, delay })).toBeCloseTo(45.7, 7)
  expect(
    measureSignalPath({ ...path, to: pin(3, "inner1"), delay }),
  ).toBeCloseTo(27.7, 7)
  expect(() =>
    measureSignalPath({ ...path, delay: { ...delay, viaTransitionPs: -1 } }),
  ).toThrow("Invalid via delay")
})
