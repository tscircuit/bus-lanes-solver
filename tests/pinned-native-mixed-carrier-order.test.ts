import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"
import type { SimpleRouteJson } from "../lib/types"

test("a shared pair/command carrier precedes independent commands unless the caller supplies an order", () => {
  const names = ["OUT0", "OUT1", "CK_P", "CK_N", "CMD0", "CMD1"]
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: true,
    bounds: { minX: -5, maxX: 5, minY: -4, maxY: 4 },
    connections: names.map((name, i) => ({
      name,
      pointsToConnect: [
        { x: -3, y: i * 0.8 - 2, layer: "top" },
        { x: 3, y: i * 0.8 - 2, layer: "top" },
      ],
    })),
    buses: [
      {
        busId: "OUT",
        connectionNames: names.slice(0, 2),
        allowedLayers: ["bottom"],
        minLength: 6,
        maxLength: 12,
        maxLengthSkew: 6,
      },
      {
        busId: "CLOCK",
        connectionNames: names.slice(2, 4),
        allowedLayers: ["inner1"],
        minLength: 6,
        maxLength: 12,
        maxLengthSkew: 1,
      },
      {
        busId: "COMMAND",
        connectionNames: names.slice(4),
        allowedLayers: ["inner1"],
        minLength: 6,
        maxLength: 12,
        maxLengthSkew: 6,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["CK_P", "CK_N"],
        traceGap: 0.1,
        lengthTolerance: 0.05,
        maxUncoupledLength: 3,
      },
    ],
    obstacles: [-3, 3].flatMap((x, side) =>
      names.map((name, i) => ({
        type: "rect",
        shape: "circle" as const,
        componentId: `U${side}`,
        center: { x, y: i * 0.8 - 2 },
        width: 0.4,
        height: 0.4,
        layers: ["top"],
        connectedTo: [name],
      })),
    ),
  }
  const before = structuredClone(input)
  for (const carrierOrder of [undefined, ["bottom"]]) {
    const solver = new BusLanesPipelineSolver(input, {
      singleCarrier: { carrierOrder },
    })
    let firstCarrier: string | undefined
    try {
      while (!solver.solved && !solver.failed) {
        solver.step()
        const group = solver.stats.nativeGroups?.groupName
        if (!firstCarrier && (group === "bottom" || group === "inner1"))
          firstCarrier = group
      }
      expectCompletedRouting(solver, before)
      expect(solver.traces).toHaveLength(6)
      expect(input).toEqual(before)
      expect(firstCarrier).toBe(carrierOrder ? "bottom" : "inner1")
    } finally {
      if (!solver.solved && !solver.failed) solver.tryFinalAcceptance()
    }
  }
}, 30_000)
