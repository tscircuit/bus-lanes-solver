import { expect, test } from "bun:test"
import { getPadEscape } from "../lib/pad-escape"
import type { SimpleRouteJson } from "../lib/types"

test("a single plane terminal retains its native via escape", (): void => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -2, maxX: 2, minY: -2, maxY: 2 },
    connections: [
      {
        name: "power",
        pointsToConnect: [
          { x: 0, y: 0, layer: "top", pcb_port_id: "power-pad" },
        ],
      },
    ],
    obstacles: [
      {
        type: "rect",
        componentId: "U1",
        center: { x: 0, y: 0 },
        width: 0.3,
        height: 0.3,
        layers: ["top"],
        connectedTo: ["power", "power-pad"],
      },
      {
        type: "rect",
        componentId: "U1",
        center: { x: 0.8, y: 0 },
        width: 0.3,
        height: 0.3,
        layers: ["top"],
        connectedTo: ["other"],
      },
    ],
  }
  const original = structuredClone(input)
  expect(
    getPadEscape({
      input,
      connection: input.connections[0],
      end: 0,
      viaTargetLayer: "bottom",
    }),
  ).toBe("via_site")
  expect(input).toEqual(original)
})
