import { expect, test } from "bun:test"
import { preserveSurfaceAccess } from "../lib/preserve-surface-access"
import type { Obstacle, SimpleRouteJson, Trace, Wire } from "../lib/types"

test("a covered array can share an exit when its center pad cannot drill", () => {
  const start = wire(1, "top")
  const end = wire(9, "bottom")
  const landing = wire(7, "bottom")
  const pad = { type: "rect", width: 0.3, height: 0.3 }
  const obstacles: Obstacle[] = [
    { ...pad, center: start, layers: ["top"], connectedTo: ["lane", "in"] },
    { ...pad, center: end, layers: ["bottom"], connectedTo: ["lane", "out"] },
    // Bottom copper prevents drilling anywhere under the 3 by 3 array.
    {
      type: "rect",
      center: { x: 4, y: 4 },
      width: 2.6,
      height: 2.6,
      layers: ["bottom"],
      connectedTo: [],
    },
  ]
  for (let i = 0; i < 9; i++) {
    const x = 3.4 + (i % 3) * 0.6
    const y = 3.4 + Math.floor(i / 3) * 0.6
    const net = "signal" + i
    obstacles.push(
      {
        ...pad,
        componentId: "U1",
        width: 0.32,
        center: { x, y },
        layers: ["top"],
        connectedTo: [net, "pad" + i],
      },
      {
        ...pad,
        center: { x: 1 + i, y: 8 },
        layers: ["top", "bottom"],
        connectedTo: [net, "peer" + i],
      },
    )
  }
  const input: SimpleRouteJson = {
    bounds: { minX: 0, minY: 0, maxX: 11, maxY: 9 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    connections: [{ name: "lane", pointsToConnect: [start, end] }],
    obstacles,
  }
  const carrier: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "carrier",
    connection_name: "lane",
    route: [landing, end],
  }
  const via = {
    route_type: "via" as const,
    x: 7,
    y: 4.3,
    from_layer: "top",
    to_layer: "bottom",
    via_diameter: 0.3,
    via_hole_diameter: 0.15,
  }
  const escape: Trace = {
    ...carrier,
    pcb_trace_id: "escape",
    route: [start, wire(7, "top"), via, landing],
  }
  const search = preserveSurfaceAccess(input, {
    input,
    traces: [carrier],
    escapes: [escape],
  })
  let result = search.next()
  while (!result.done) result = search.next()
  expect(result.value).toBe(true)
  expect(escape.route.some((p) => Math.abs(p.y - 4) > 1.3)).toBe(true)
  expect(escape.route.slice(-2)).toEqual([via, landing])
  expect(carrier.route).toEqual([landing, end])
})

function wire(x: number, layer: string): Wire {
  return { route_type: "wire", x, y: 4.3, width: 0.1, layer }
}
