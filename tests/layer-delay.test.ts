import { test, expect } from "bun:test"
import { measureSignalPath } from "../lib/measure-signal-path"
import type { Wire, Trace, SimpleRouteJson } from "../lib/types"

function pin({
  x,
  layer,
  y = 0,
}: {
  x: number
  layer: string
  y?: number
}): Wire {
  return {
    route_type: "wire",
    x,
    y,
    layer,
    width: 0.1,
  }
}

test("electrical delay accounts for the used barrel and ignores open branches", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    layerDepths: { top: 0, inner1: 0.1, inner2: 0.95, bottom: 1.1 },
    minTraceWidth: 0.1,
    bounds: { minX: -6, minY: -6, maxX: 6, maxY: 6 },
    connections: [],
    obstacles: [],
  }
  const from = pin({ x: 0, layer: "top" })
  const to = pin({ x: 5, layer: "inner1" })
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "pair",
    connection_name: "signal",
    route: [
      from,
      pin({ x: 2, layer: "top" }),
      { route_type: "via", x: 2, y: 0, from_layer: "top", to_layer: "inner1" },
      pin({ x: 2, layer: "inner1" }),
      to,
    ],
  }
  const stub = {
    ...trace,
    pcb_trace_id: "stub",
    route: [
      pin({ x: 4, layer: "inner1" }),
      pin({ x: 4, layer: "inner1", y: 2 }),
    ],
  }
  const path = {
    input,
    connectionName: "signal",
    traces: [stub, trace],
    from,
    to,
  }
  const delay = {
    psPerMm: { top: 6, inner1: 7, inner2: 7, bottom: 6 },
    viaPsPerMm: 7,
  }
  expect(measureSignalPath(path)).toBeCloseTo(5.1, 7)
  expect(measureSignalPath({ ...path, delay })).toBeCloseTo(33.7, 7)
  expect(() =>
    measureSignalPath({
      ...path,
      input: { ...input, layerDepths: undefined },
      delay,
    }),
  ).toThrow("layer depths")
})
