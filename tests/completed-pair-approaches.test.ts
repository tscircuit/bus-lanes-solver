import "bun-match-svg"
import { expect, test } from "bun:test"
import { analyzePcbStyle } from "@tscircuit/circuit-json-pcb-style-analysis/analysis"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { simplifyCompletedPairApproaches } from "../lib/simplify-matched-traces"
import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { pairCouplingReports } from "../lib/pair-coupling"
import { length } from "../lib/geometry"
import type { CircuitJson } from "circuit-json"
import type { SimpleRouteJson, Trace, Wire } from "../lib/types"

function pairedTrace(y: number, name: string): Trace {
  let x = -4.1
  const wire = (x: number, y: number, layer: string): Wire => ({
    route_type: "wire",
    x,
    y,
    layer,
    width: 0.1,
  })
  const route: Trace["route"] = [
    wire(-4.5, y, "top"),
    wire(x, y, "top"),
    {
      route_type: "via",
      x,
      y,
      from_layer: "top",
      to_layer: "inner1",
      via_diameter: 0.2,
      via_hole_diameter: 0.1,
    },
    wire(x, y, "inner1"),
  ]
  for (let i = 0; i < 8; i++) {
    x += 0.1
    y += 0.1
    route.push(wire(x, y, "inner1"))
    x += 0.15
    route.push(wire(x, y, "inner1"))
  }
  const start = route.length - 1
  route.push(wire(2.1, y, "inner1"))
  const end = route.length - 1
  route.push(
    wire(3.5, y, "inner1"),
    {
      route_type: "via",
      x: 3.5,
      y,
      from_layer: "inner1",
      to_layer: "top",
      via_diameter: 0.2,
      via_hole_diameter: 0.1,
    },
    wire(3.5, y, "top"),
    wire(3.9, y, "top"),
  )
  return {
    type: "pcb_trace",
    pcb_trace_id: name,
    connection_name: name,
    route,
    coupledSection: [start, end],
  }
}

test("completed pair approaches lose staircases without moving vias or coupled copper", async () => {
  const traces = [pairedTrace(-1, "positive"), pairedTrace(-0.65, "negative")]
  const input: SimpleRouteJson = {
    layerCount: 4,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 5, minY: -2, maxY: 2 },
    obstacles: [],
    connections: traces.map((t) => ({
      name: t.connection_name!,
      pointsToConnect: [t.route[0], t.route.at(-1)!] as Wire[],
    })),
    differentialPairs: [
      {
        connectionNames: ["positive", "negative"],
        traceGap: 0.25,
        lengthTolerance: 0.01,
        maxUncoupledLength: 7.5,
      },
    ],
  }
  const before = structuredClone({ input, traces })
  expect(analyzePcbStyle(traces as CircuitJson).issues.length).toBeGreaterThan(
    0,
  )
  const cleaned = simplifyCompletedPairApproaches(input, traces)
  expect(analyzePcbStyle(cleaned as CircuitJson).issues).toEqual([])
  for (const [i, trace] of cleaned.entries()) {
    expect(trace.route.filter((p) => p.route_type === "via")).toEqual(
      traces[i].route.filter((p) => p.route_type === "via"),
    )
    expect(
      trace.route.slice(trace.coupledSection![0], trace.coupledSection![1] + 1),
    ).toEqual(
      traces[i].route.slice(
        traces[i].coupledSection![0],
        traces[i].coupledSection![1] + 1,
      ),
    )
    expect(length(trace.route)).toBeCloseTo(length(traces[i].route), 8)
  }
  const args = {
    inputSrj: getFanoutValidationSrj(input),
    routedSrj: getFanoutValidationSrj({ ...input, traces: cleaned }),
  }
  expect(validateOriginalEndpointConnectivity(args).valid).toBe(true)
  expect(validateRoutedCopperDrc({ ...args, clearance: 0.1 }).valid).toBe(true)
  expect(
    pairCouplingReports(input, cleaned).every((pair) => pair.matched),
  ).toBe(true)
  expect({ input, traces }).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title: "2/2 complete; vias, coupling, length and physical DRC pass",
      lines: cleaned.flatMap((t) =>
        t.route.flatMap((p, i) => {
          const q = t.route[i - 1]
          return p.route_type === "wire" &&
            q?.route_type === "wire" &&
            p.layer === q.layer
            ? [
                {
                  points: [q, p],
                  strokeColor: p.layer === "top" ? "#e90" : "#45d",
                  strokeWidth: p.width,
                },
              ]
            : []
        }),
      ),
      circles: cleaned.flatMap((t) =>
        t.route
          .filter((p) => p.route_type === "via")
          .map((p) => ({ center: p, radius: 0.1, fill: "#45d" })),
      ),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
