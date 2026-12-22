import { expect, test } from "bun:test"
import { remainingPlaneSites } from "../lib/remaining-plane-sites"
import type { SimpleRouteJson, Trace } from "../lib/types"

function drop(name: string, x: number, y: number): Trace {
  return {
    type: "pcb_trace",
    connection_name: name,
    pcb_trace_id: name,
    route: [
      { route_type: "wire", layer: "bottom", x: x - 0.3, y, width: 0.1 },
      { route_type: "wire", layer: "bottom", x, y, width: 0.1 },
      {
        route_type: "via",
        from_layer: "bottom",
        to_layer: "inner1",
        x,
        y,
        via_diameter: 0.3,
      },
      { route_type: "wire", layer: "inner1", x, y, width: 0.1 },
    ],
  }
}

test("a staged bus protects the last via site of a trapped plane ball", (): void => {
  const input: SimpleRouteJson = {
    bounds: { minX: -4, maxX: 4, minY: -4, maxY: 4 },
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    connections: [],
    traces: [drop("ground", 2, 2)],
    obstacles: [
      {
        type: "rect",
        center: { x: 0, y: 0 },
        width: 7,
        height: 7,
        layers: ["inner1"],
        isCopperPour: true,
        connectedTo: ["ground"],
      },
      ...[-0.6, 0, 0.6].flatMap((x) =>
        [-0.6, 0, 0.6].map((y) => ({
          type: "rect",
          shape: "circle" as const,
          center: { x, y },
          componentId: "fpga",
          width: 0.26,
          height: 0.26,
          layers: ["top"],
          connectedTo: x === 0 && y === 0 ? ["ground"] : [],
        })),
      ),
    ],
  }
  const escapes = [drop("a", -0.3, 0.3), drop("b", -0.3, -0.3)]
  expect(remainingPlaneSites({ input, escapes })).toEqual([])
  escapes.push(drop("c", 0.3, -0.3))
  const sites = remainingPlaneSites({ input, escapes })
  expect(sites).toHaveLength(1)
  expect(sites[0].center).toEqual({ x: 0.3, y: 0.3 })
  expect(sites[0].layers).toHaveLength(4)
  expect(
    remainingPlaneSites({ input: { ...input, traces: [] }, escapes }),
  ).toEqual([])
  input.obstacles.push({
    type: "rect",
    center: sites[0].center,
    width: 0.2,
    height: 0.2,
    layers: ["bottom"],
    connectedTo: ["ground"],
  })
  expect(remainingPlaneSites({ input, escapes })).toEqual([])
})
