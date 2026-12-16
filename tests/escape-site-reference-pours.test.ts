import { expect, test } from "bun:test"
import { getEscapeSiteReservations } from "../lib/escape-site-reservations"
import type { Obstacle, SimpleRouteJson } from "../lib/types"

test("reference pours preserve a pending ball's in-pad escape while real backside copper blocks it", () => {
  const ball = { x: 0.8, y: 0 }
  const pads: Obstacle[] = [-0.8, 0, 0.8].flatMap((x) =>
    [-0.8, 0, 0.8].map((y) => ({
      type: "rect",
      componentId: "U1",
      center: { x, y },
      width: 0.4,
      height: 0.4,
      layers: ["top"],
      connectedTo:
        y === 0 && x === 0
          ? ["LANE", "lane"]
          : y === 0 && x === 0.8
            ? ["PENDING", "pending"]
            : [],
      circuitJsonMetadata: {
        pcb_port_id: x === 0 && y === 0 ? "lane" : "pending",
      },
    })),
  )
  const input: SimpleRouteJson = {
    layerCount: 8,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    allowViaInPad: true,
    bounds: { minX: -3, maxX: 9, minY: -3, maxY: 3 },
    connections: [
      {
        name: "LANE",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "lane" },
          { x: 8, y: 0, layer: "top", pcb_port_id: "far" },
        ],
      },
    ],
    obstacles: [
      ...pads,
      {
        type: "rect",
        componentId: "U2",
        center: { x: 8, y: 0 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["LANE", "far"],
      },
      {
        type: "rect",
        componentId: "R1",
        center: { x: 4, y: -2 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: ["PENDING", "load"],
      },
    ],
  }
  const original = structuredClone(input)
  const baseline = getEscapeSiteReservations(input)
  const reservation = baseline.find((o) => o.connectedTo.includes("PENDING"))!
  expect(reservation.center).toEqual(ball)
  expect(reservation.layers).toHaveLength(7)
  const reference = structuredClone(input)
  for (const layer of ["inner1", "inner4", "inner6"])
    reference.obstacles.push({
      type: "rect",
      isCopperPour: true,
      center: { x: 0, y: 0 },
      width: 20,
      height: 20,
      layers: [layer],
      connectedTo: ["GND"],
    })
  expect(getEscapeSiteReservations(reference)).toEqual(baseline)
  const physical = structuredClone(reference)
  physical.obstacles.push({
    type: "rect",
    componentId: "C1",
    center: { x: 0.8, y: -0.3 },
    width: 0.7,
    height: 0.4,
    layers: ["bottom"],
    connectedTo: ["POWER"],
  })
  const outsidePad = getEscapeSiteReservations(physical).find((o) =>
    o.connectedTo.includes("PENDING"),
  )!
  expect(outsidePad.layers).toHaveLength(8)
  expect(outsidePad.center).not.toEqual(ball)
  expect(input).toEqual(original)
})
