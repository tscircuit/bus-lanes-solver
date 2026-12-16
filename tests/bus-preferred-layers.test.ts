import { expect, test } from "bun:test"
import { BusLanesPipelineSolver } from "../lib"
import type { SimpleRouteJson, Trace } from "../lib/types"

/**
 * Two-connection pair bus on a 4-layer stack. Both endpoints are component pads
 * on `top`, so every allowed carrier layer stays legal for the pair.
 */
function pairBus(
  bus: Partial<NonNullable<SimpleRouteJson["buses"]>[number]>,
): SimpleRouteJson {
  const allowedLayers = (bus.allowedLayers ?? ["top", "bottom"]) as string[]
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -5, maxY: 5 },
    obstacles: [],
    connections: [
      {
        name: "DIFF_P",
        pointsToConnect: [
          { x: -2, y: 0.5, layer: "top" },
          { x: 2, y: 0.5, layer: "top" },
        ],
      },
      {
        name: "DIFF_N",
        pointsToConnect: [
          { x: -2, y: -0.5, layer: "top" },
          { x: 2, y: -0.5, layer: "top" },
        ],
      },
    ],
    buses: [
      {
        busId: "DIFF",
        name: "DIFF",
        connectionNames: ["DIFF_P", "DIFF_N"],
        maxLengthSkew: 0.127,
        allowedLayers,
        ...bus,
      },
    ],
    differentialPairs: [
      {
        connectionNames: ["DIFF_P", "DIFF_N"],
        lengthTolerance: 0,
        traceGap: 0.18,
        maxUncoupledLength: 10,
      },
    ],
    traces: [],
  }
  // The component pads reach every layer the pair is allowed to use.
  input.obstacles = input.connections.flatMap((connection) =>
    connection.pointsToConnect.map((point) => ({
      componentId: "U1",
      center: { x: point.x, y: point.y },
      width: 0.5,
      height: 0.5,
      layers: allowedLayers,
      connectedTo: [connection.name],
    })),
  )
  return input
}

/** The carrier layer carrying most of each connection's copper, in input order. */
function carriers(
  traces: Trace[],
  input: SimpleRouteJson,
): (string | undefined)[] {
  return input.connections.map((connection) => {
    const length = new Map<string, number>()
    for (const trace of traces) {
      if (trace.connection_name !== connection.name) continue
      for (const point of trace.route) {
        if (point.route_type !== "wire") continue
        length.set(point.layer, (length.get(point.layer) ?? 0) + 1)
      }
    }
    return [...length.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  })
}

const SOLVE_TIMEOUT_MS = 20_000

test(
  "preferredLayers moves a two-connection pair off the pad layer",
  () => {
    const baseline = pairBus({})
    const without = new BusLanesPipelineSolver(baseline)
    without.solve()
    expect(without.error).toBeNull()
    expect(carriers(without.traces, baseline)).toEqual(["top", "top"])

    const preferred = pairBus({
      allowedLayers: ["top", "bottom"],
      preferredLayers: ["bottom"],
    })
    const solver = new BusLanesPipelineSolver(preferred)
    solver.solve()
    expect(solver.error).toBeNull()
    expect(carriers(solver.traces, preferred)).toEqual(["bottom", "bottom"])
  },
  SOLVE_TIMEOUT_MS,
)

test(
  "without preferredLayers the pair keeps its zero-via top carrier",
  () => {
    const input = pairBus({})
    const solver = new BusLanesPipelineSolver(input)
    solver.solve()
    expect(solver.error).toBeNull()
    expect(carriers(solver.traces, input)).toEqual(["top", "top"])
  },
  SOLVE_TIMEOUT_MS,
)

test(
  "preferredLayer selects the same carrier as preferredLayers",
  () => {
    const input = pairBus({
      allowedLayers: ["top", "bottom"],
      preferredLayer: "bottom",
    })
    const solver = new BusLanesPipelineSolver(input)
    solver.solve()
    expect(solver.error).toBeNull()
    expect(carriers(solver.traces, input)).toEqual(["bottom", "bottom"])
  },
  SOLVE_TIMEOUT_MS,
)

test(
  "preferredLayers order outranks the zero-via top carrier",
  () => {
    const input = pairBus({
      allowedLayers: ["top", "inner1", "bottom"],
      preferredLayers: ["inner1", "bottom"],
    })
    const solver = new BusLanesPipelineSolver(input)
    solver.solve()
    expect(solver.error).toBeNull()
    expect(carriers(solver.traces, input)).toEqual(["inner1", "inner1"])
  },
  SOLVE_TIMEOUT_MS,
)
