import { expect, test } from "bun:test"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import { routeCoupledPair } from "../lib/coupled-pair-routing"
import { fixedCopper } from "../lib/vector-scene"
import type { SimpleRouteJson } from "../lib/types"

test("coupled wires select one layer without retaining terminal layer domains", () => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -6, maxX: 6, minY: -3, maxY: 3 },
    obstacles: [],
    connections: [
      {
        name: "P",
        pointsToConnect: [-4, 4].map((x) => ({
          x,
          y: -0.11,
          layer: "top",
          layers: ["top", "bottom"],
        })),
      },
      {
        name: "N",
        pointsToConnect: [-4, 4].map((x) => ({
          x,
          y: 0.11,
          layer: "top",
          layers: ["top", "bottom"],
        })),
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        lengthTolerance: 0.127,
        traceGap: 0.12,
        maxUncoupledLength: 0.01,
      },
    ],
  }
  const before = structuredClone(input)
  const routing = routeCoupledPair(
    input,
    input.differentialPairs![0],
    fixedCopper(input),
  )
  let routed = routing.next()
  while (!routed.done) routed = routing.next()
  expect(routed.value).toHaveLength(2)
  const traces = routed.value!
  const fixedLayerInput: SimpleRouteJson = {
    ...input,
    connections: input.connections.map((connection) => {
      const trace = traces.find(
        (trace) => trace.connection_name === connection.name,
      )!
      const first = trace.route[0]
      const last = trace.route.at(-1)!
      if (first.route_type !== "wire" || last.route_type !== "wire")
        throw Error("A planar pair must have wire terminals")
      return { ...connection, pointsToConnect: [first, last] }
    }),
  }
  const validator = BusLanesSolver.forValidation(fixedLayerInput, traces)
  validator.solve()

  expect(validator.error).toBeNull()
  expect(validator.solved).toBe(true)
  expect(input).toEqual(before)
})
