import { expect, test } from "bun:test"
import { analyzePcbStyle } from "@tscircuit/circuit-json-pcb-style-analysis"
import type { CircuitJson } from "circuit-json"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { length } from "../lib/geometry"
import { pairCouplingReports } from "../lib/pair-coupling"
import { simplifyMatchedTraces } from "../lib/simplify-matched-traces"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

test("simplifies both pair approaches without changing matched lengths or the shared corridor", () => {
  const points = [
    { x: 0, y: 0 },
    { x: 0.2, y: 0 },
    { x: 0.4, y: 0.2 },
    { x: 0.6, y: 0.2 },
    { x: 0.8, y: 0.4 },
    { x: 1, y: 0.4 },
    { x: 1.2, y: 0.6 },
    { x: 1.4, y: 0.6 },
    { x: 1.6, y: 0.8 },
    { x: 2, y: 0.8 },
    { x: 2.1, y: 0.85 },
    { x: 3, y: 0.85 },
    { x: 4, y: 0.8 },
    { x: 4.2, y: 0.8 },
    { x: 4.4, y: 1 },
    { x: 4.6, y: 1 },
    { x: 4.8, y: 1.2 },
    { x: 5, y: 1.2 },
  ]
  const traces: (Omit<Trace, "route"> & { route: Wire[] })[] = ["p", "n"].map(
    (name, index) => ({
      type: "pcb_trace",
      pcb_trace_id: name,
      connection_name: name,
      coupledSection: [9, 12],
      curvedSegments: [10, 11, 12],
      route: points.map((point) => ({
        ...point,
        y: point.y + index * 0.4,
        route_type: "wire",
        width: 0.1,
        layer: "top",
      })),
    }),
  )
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 6, minY: -1, maxY: 3 },
    obstacles: [],
    traces: [],
    connections: traces.map((trace) => ({
      name: trace.connection_name!,
      pointsToConnect: [trace.route[0]!, trace.route.at(-1)!],
    })),
    differentialPairs: [
      {
        connectionNames: ["p", "n"],
        lengthTolerance: 0.001,
        traceGap: 0.3,
        maxUncoupledLength: 5,
      },
    ],
  }
  expect(
    analyzePcbStyle(traces as CircuitJson, {
      issueTypes: ["PcbTraceStaircase"],
    }).issues.length,
  ).toBeGreaterThan(0)
  const original = structuredClone(traces)
  const originalInput = structuredClone(input)
  const refined = simplifyMatchedTraces(input, traces)
  expect(
    pairCouplingReports(input, original).every((report) => report.matched),
  ).toBeTrue()
  expect(
    pairCouplingReports(input, refined).every((report) => report.matched),
  ).toBeTrue()
  for (const [index, trace] of refined.entries()) {
    expect(trace.route.length).toBeLessThan(original[index]!.route.length)
    expect(length(trace.route)).toBeCloseTo(length(original[index]!.route), 10)
    expect(
      trace.route.slice(trace.coupledSection![0], trace.coupledSection![1] + 1),
    ).toEqual(original[index]!.route.slice(9, 13))
    expect(trace.curvedSegments!.map((point) => trace.route[point])).toEqual(
      original[index]!.curvedSegments!.map(
        (point) => original[index]!.route[point],
      ),
    )
  }
  expect(simplifyMatchedTraces(input, [traces[0]!])).toEqual([original[0]!])
  expect(
    analyzePcbStyle(refined as CircuitJson, {
      issueTypes: ["PcbTraceStaircase"],
    }).issues,
  ).toEqual([])
  const cleanPair: typeof traces = traces.map((trace) => ({
    ...trace,
    route: [
      ...trace.route.slice(0, 6),
      { ...trace.route[5]!, x: 2 },
      { ...trace.route[5]!, x: 3 },
    ],
    coupledSection: [5, 7],
    curvedSegments: [],
  }))
  const cleanInput: SimpleRouteJson = {
    ...input,
    connections: cleanPair.map((trace) => ({
      name: trace.connection_name!,
      pointsToConnect: [trace.route[0]!, trace.route.at(-1)!],
    })),
  }
  expect(
    analyzePcbStyle(cleanPair as CircuitJson, {
      issueTypes: ["PcbTraceStaircase"],
    }).issues,
  ).toEqual([])
  expect(simplifyMatchedTraces(cleanInput, cleanPair)).toEqual(cleanPair)
  const throughViaPair: Trace[] = traces.map((trace) => ({
    ...trace,
    route: [
      { ...trace.route[0]!, layer: "bottom" },
      {
        route_type: "via",
        x: trace.route[0]!.x,
        y: trace.route[0]!.y,
        from_layer: "bottom",
        to_layer: "top",
        via_diameter: 0.3,
        via_hole_diameter: 0.15,
      },
      ...trace.route,
    ],
    coupledSection: trace.coupledSection!.map((index) => index + 2) as [
      number,
      number,
    ],
    curvedSegments: trace.curvedSegments!.map((index) => index + 2),
  }))
  expect(simplifyMatchedTraces(input, throughViaPair)).toEqual(throughViaPair)
  const packagePads: SimpleRouteJson["obstacles"] = traces.flatMap((trace) =>
    [trace.route[0]!, trace.route.at(-1)!].map((point, end) => ({
      type: "rect",
      componentId: `package${end}`,
      center: point,
      width: 0.1,
      height: 0.1,
      layers: ["top"],
      connectedTo: [trace.connection_name!],
    })),
  )
  const constrainedInput: SimpleRouteJson = {
    ...input,
    obstacles: [
      ...packagePads,
      {
        type: "rect",
        center: { x: 0.3, y: -0.3 },
        width: 0.07,
        height: 0.07,
        layers: ["top"],
        connectedTo: [],
      },
    ],
  }
  expect(exteriorPairSpacingReports(constrainedInput, traces)[0]).toMatchObject(
    {
      applicable: true,
      matched: true,
    },
  )
  expect(simplifyMatchedTraces(constrainedInput, traces)).toEqual(original)
  expect(traces).toEqual(original)
  expect(input).toEqual(originalInput)
})
