import { expect, test } from "bun:test"
import { routeCoupledCarriers } from "../lib/route-coupled-carriers"
import type { SimpleRouteJson } from "../lib/types"

test("a pair ending on the carrier layer needs just one via per leg", () => {
  const connections = ["P", "N"].map((name, i) => ({
    name,
    pointsToConnect: [
      { x: 1, y: 1 + i, layer: "top" },
      { x: 7, y: 1 + i, layer: "bottom" },
    ],
  }))
  const input: SimpleRouteJson = {
    connections,
    minViaHoleDiameter: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    buses: [
      { busId: "pair", connectionNames: ["P", "N"], maxLengthSkew: 0.12 },
    ],
    layerCount: 4,
    allowedLayers: ["bottom"],
    differentialPairs: [
      { connectionNames: ["P", "N"], lengthTolerance: 0.12, traceGap: 0.13 },
    ],
    bounds: { minX: 0, maxX: 8, minY: 0, maxY: 5 },
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    allowViaInPad: true,
    obstacles: connections.flatMap(({ name, pointsToConnect }) =>
      pointsToConnect.map(({ x, y, layer }) => ({
        componentId: layer,
        center: { x, y },
        layers: [layer],
        width: 0.4,
        height: 0.4,
        connectedTo: [name],
      })),
    ),
  }
  const router = routeCoupledCarriers(input, [])
  let step = router.next()
  while (!step.done) step = router.next()
  expect(step.value).toHaveLength(2)
  for (const { route } of step.value) {
    const vias = route.filter((point) => point.route_type === "via")
    expect(vias).toHaveLength(1)
    expect(vias[0]).toMatchObject({
      x: 1,
      from_layer: "top",
      to_layer: "bottom",
    })
    expect(route.at(-1)).toMatchObject({ x: 7, layer: "bottom" })
  }
})
