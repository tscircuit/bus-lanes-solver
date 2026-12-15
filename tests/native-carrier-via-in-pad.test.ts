import { expect, test } from "bun:test"
import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import { NativeCarrierRouter } from "../lib/native-carrier-router"
import type { SimpleRouteJson } from "../lib/types"

test("native carrier honors a permitted, contained terminal via and keeps physical clearance", () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    allowViaInPad: true,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -4, maxX: 4, minY: -2, maxY: 2 },
    connections: [
      {
        name: "DATA",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: 0, layer: "inner1" },
        ],
      },
    ],
    obstacles: [-2, 2].map((x, i) => ({
      type: "rect",
      shape: "circle",
      componentId: `U${i}`,
      center: { x, y: 0 },
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo: ["DATA"],
    })),
  }
  const solve = (problem: SimpleRouteJson) => {
    const router = new NativeCarrierRouter(problem, 0.1, [
      new Float32Array(81 * 41),
      new Float32Array(81 * 41),
    ])
    const search = router.route(problem.connections[0], {
      forcedVia: { x: -2, y: 0 },
      carrierRegion: problem.bounds,
      maxExpansions: 10000,
    })
    let result = search.next()
    while (!result.done) result = search.next()
    return result.value?.trace ?? null
  }
  const trace = solve(input)
  expect(trace).not.toBeNull()
  expect(
    trace!.route.some((p) => p.route_type === "via" && p.x === -2 && p.y === 0),
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: input,
      routedSrj: { ...input, traces: [trace!] },
      clearance: 0.1,
    } as never).issues,
  ).toEqual([])
  expect(solve({ ...input, allowViaInPad: false })).toBeNull()
  const blocked = structuredClone(input)
  blocked.obstacles.push({
    type: "rect",
    componentId: "C1",
    center: { x: -2, y: 0 },
    width: 0.4,
    height: 0.4,
    layers: ["bottom"],
    connectedTo: ["OTHER"],
  })
  expect(solve(blocked)).toBeNull()
})
