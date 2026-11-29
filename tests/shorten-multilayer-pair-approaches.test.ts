import { expect, test } from "bun:test"
import { shortenPairApproaches } from "../lib/shorten-pair-approaches"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("preserves vias, escape layers, and inner-layer obstacle clearance when shortening pair approaches", () => {
  const srj: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.15,
    bounds: { minX: -2, maxX: 20, minY: -5, maxY: 5 },
    obstacles: [
      {
        type: "rect",
        layers: ["inner1"],
        center: { x: 4, y: 0 },
        width: 0.8,
        height: 0.8,
        connectedTo: ["blocker"],
      },
    ],
    connections: [
      {
        name: "dp",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top" },
          { x: 16, y: 0, layer: "top" },
        ],
      },
      {
        name: "dn",
        pointsToConnect: [
          { x: 0, y: -0.3, layer: "top" },
          { x: 16, y: -0.3, layer: "top" },
        ],
      },
    ],
    differentialPairs: [
      { connectionNames: ["dp", "dn"], lengthTolerance: 0.05, traceGap: 0.15 },
    ],
  }

  const traceDp: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "t_dp",
    connection_name: "dp",
    coupledSection: [6, 7],
    curvedSegments: [4],
    route: [
      { route_type: "wire", x: 0, y: 0, width: 0.15, layer: "top" },
      { route_type: "wire", x: 1, y: 0, width: 0.15, layer: "top" },
      { route_type: "via", x: 1, y: 0, from_layer: "top", to_layer: "inner1" },
      { route_type: "wire", x: 1, y: 0, width: 0.15, layer: "inner1" },
      { route_type: "wire", x: 3, y: 2, width: 0.15, layer: "inner1" },
      { route_type: "wire", x: 5, y: 2, width: 0.15, layer: "inner1" },
      { route_type: "wire", x: 7, y: 0, width: 0.15, layer: "inner1" },
      { route_type: "wire", x: 14, y: 0, width: 0.15, layer: "inner1" },
      { route_type: "via", x: 14, y: 0, from_layer: "inner1", to_layer: "top" },
      { route_type: "wire", x: 14, y: 0, width: 0.15, layer: "top" },
      { route_type: "wire", x: 16, y: 0, width: 0.15, layer: "top" },
    ],
  }

  const obstructedResult = shortenPairApproaches(srj, [traceDp])[0]
  expect(obstructedResult).toBeDefined()
  expect(
    obstructedResult?.route.filter((point) => point.route_type === "via"),
  ).toEqual([
    { route_type: "via", x: 1, y: 0, from_layer: "top", to_layer: "inner1" },
    { route_type: "via", x: 14, y: 0, from_layer: "inner1", to_layer: "top" },
  ])
  expect(obstructedResult?.route[0]).toMatchObject({
    route_type: "wire",
    layer: "top",
    x: 0,
    y: 0,
  })
  expect(obstructedResult?.route.at(-1)).toMatchObject({
    route_type: "wire",
    layer: "top",
    x: 16,
    y: 0,
  })
  const coupledStart = obstructedResult?.coupledSection?.[0] ?? 0
  const coupledEnd = obstructedResult?.coupledSection?.[1] ?? 0
  expect(obstructedResult?.route[coupledStart]).toMatchObject({
    route_type: "wire",
    layer: "inner1",
    x: 7,
    y: 0,
  })
  expect(obstructedResult?.route[coupledEnd]).toMatchObject({
    route_type: "wire",
    layer: "inner1",
    x: 14,
    y: 0,
  })
  const innerApproach = obstructedResult?.route.slice(3, coupledStart) ?? []
  expect(
    innerApproach.some(
      (point) => point.route_type === "wire" && Math.abs(point.y) > 0.4,
    ),
  ).toBe(true)

  const unobstructedResult = shortenPairApproaches({ ...srj, obstacles: [] }, [
    traceDp,
  ])[0]
  expect(
    unobstructedResult?.route.filter((point) => point.route_type === "via"),
  ).toHaveLength(2)
  expect(unobstructedResult?.coupledSection).toEqual([4, 5])
})
