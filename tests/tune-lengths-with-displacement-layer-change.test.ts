import { expect, test } from "bun:test"
import { length } from "../lib/geometry"
import { tuneLengthsWithDisplacement } from "../lib/tune-lengths-with-displacement"
import { fixedCopper, VectorScene } from "../lib/vector-scene"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("displacing length tuning moves a lane to a reachable layer with room", () => {
  // Top-layer walls leave a 0.26 mm centerline corridor: no room for 2 mm of
  // added length. The bottom layer is open. Board mm, +X right, +Y up.
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 4, minY: -2, maxY: 2 },
    obstacles: [-1, 1].map((sign) => ({
      type: "rect",
      center: { x: 1.5, y: sign * 0.525 },
      width: 5,
      height: 0.49,
      layers: ["top"],
      connectedTo: [],
    })),
    connections: [
      {
        name: "D",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top" },
          { x: 3, y: 0, layer: "top" },
        ],
      },
    ],
  }
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "lane_D",
    connection_name: "D",
    route: [0, 3].map((x) => ({
      x,
      y: 0,
      route_type: "wire",
      layer: "top",
      width: 0.1,
    })),
  }
  const targets = new Map([["D", 5]])
  expect(() =>
    tuneLengthsWithDisplacement({
      input,
      traces: [trace],
      targets,
      terminalLayers: new Map(),
    }),
  ).toThrow("Insufficient tuning clearance for D")
  const [tuned] = tuneLengthsWithDisplacement({
    input,
    traces: [trace],
    targets,
    terminalLayers: new Map([["D", ["top", "bottom"]]]),
  })
  expect(
    tuned.route.every(
      (point) => point.route_type === "wire" && point.layer === "bottom",
    ),
  ).toBe(true)
  expect(length(tuned.route)).toBeCloseTo(5, 6)
  expect(tuned.route[0]).toMatchObject({ x: 0, y: 0 })
  expect(tuned.route.at(-1)).toMatchObject({ x: 3, y: 0 })
  const bottomConnection = {
    ...input.connections[0],
    pointsToConnect: input.connections[0].pointsToConnect.map((point) => ({
      ...point,
      layer: "bottom",
    })) as (typeof input.connections)[0]["pointsToConnect"],
  }
  expect(
    new VectorScene(
      input,
      bottomConnection,
      0.1,
      fixedCopper(input),
    ).pathVisible(tuned.route),
  ).toBe(true)
})
