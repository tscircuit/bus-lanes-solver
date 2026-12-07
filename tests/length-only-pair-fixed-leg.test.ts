import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import {
  BusLanesPipelineSolver,
  type SimpleRouteJson,
  type Trace,
} from "../lib"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import { busLengthReports, pairLengthReports } from "../lib/route-lengths"
import { nativeValidationSrj } from "./fixtures/expect-completed-routing"

/** The layers a lane runs on besides top, where both of its escapes are. */
function getCarrierLayers(lane: Trace): string[] {
  const layers = new Set<string>()
  for (const point of lane.route)
    if (point.route_type === "wire" && point.layer !== "top")
      layers.add(point.layer)
  return [...layers]
}

/**
 * The first H616 data byte with the negative leg of its strobe pair handed
 * over by an earlier phase: its escapes are supplied copper that ends in a via
 * on `layer`, and the leg is routed from those vias.
 */
function getByteWithFixedStrobeLeg(layer: string) {
  const { input } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson }
  const bus = input.buses![0]
  const byte: SimpleRouteJson = {
    ...input,
    connections: input.connections.filter((connection) =>
      bus.connectionNames.includes(connection.name),
    ),
    buses: [bus],
    differentialPairs: input.differentialPairs!.filter((pair) =>
      pair.connectionNames.every((name) => bus.connectionNames.includes(name)),
    ),
  }
  const [free, fixed] = byte.differentialPairs![0].connectionNames
  const leg = byte.connections.find((connection) => connection.name === fixed)!
  const escaped = initialSignalDogbones(
    { ...byte, connections: [leg], buses: [], differentialPairs: [] },
    {
      targetLayers: new Map([[fixed, layer]]),
      viaDiameter: byte.minViaPadDiameter ?? 0.6,
      viaHoleDiameter: byte.minViaHoleDiameter ?? 0.3,
      traceWidth: leg.width ?? byte.minTraceWidth,
      clearance: byte.minTraceToPadEdgeClearance ?? 0.075,
      boardEdgeClearance: byte.minBoardEdgeClearance,
      holeToHoleClearance: byte.minViaHoleEdgeToViaHoleEdgeClearance,
    },
    0,
  )
  const handedOver: SimpleRouteJson = {
    ...byte,
    traces: escaped.traces.map((trace) => ({
      ...trace,
      source_trace_id: leg.source_trace_id,
    })) as Trace[],
    connections: byte.connections.map((connection) =>
      connection.name === fixed
        ? {
            ...connection,
            pointsToConnect: escaped.connections[0].pointsToConnect.map(
              ({ x, y }) => ({ x, y, layer }),
            ),
          }
        : connection,
    ),
  }
  return { input: handedOver, free, fixed }
}

test.each(["inner1", "inner3", "inner5"])(
  "a strobe leg handed over on %s takes its partner to that layer",
  (layer) => {
    const { input, free, fixed } = getByteWithFixedStrobeLeg(layer)
    const original = structuredClone(input)
    const solver = new BusLanesPipelineSolver(input)
    solver.solve()

    expect(solver.error).toBeNull()
    expect(solver.solved).toBe(true)
    expect(input).toEqual(original)
    const output = solver.getOutput()
    expect(output.traces.slice(0, input.traces!.length)).toEqual(input.traces!)
    // Both legs run on the layer the supplied leg arrives on.
    for (const name of [free, fixed])
      expect(
        solver.traces
          .filter((trace) => trace.connection_name === name)
          .flatMap(getCarrierLayers),
      ).toEqual([layer])
    for (const report of busLengthReports(input, solver.traces))
      expect(report.matched).toBe(true)
    expect(
      pairLengthReports(input, solver.traces).every((report) => report.matched),
    ).toBe(true)

    const native = {
      inputSrj: nativeValidationSrj(input),
      routedSrj: nativeValidationSrj(output),
    }
    expect(validateOriginalEndpointConnectivity(native).valid).toBe(true)
    // The supplied escapes end in the vias the leg is routed from, which the
    // native check reports as vias at an endpoint; every other rule holds.
    const drc = validateRoutedCopperDrc({
      ...native,
      clearance: input.minTraceToPadEdgeClearance ?? 0.075,
    })
    expect(
      drc.issues.filter(
        (issue) =>
          issue.code !== "via-at-endpoint" ||
          !input.traces!.some((trace) => trace.pcb_trace_id === issue.traceId),
      ),
    ).toEqual([])
  },
  // About 3 s locally; a slower runner needs more than the 5 s default.
  60_000,
)
