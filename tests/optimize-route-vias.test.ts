import { expect, test } from "bun:test"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { optimizeRouteVias, type RouteViaOptimizationOptions } from "../lib"
import { optimizeRouteViasSteps } from "../lib/optimize-route-vias"
import type {
  Connection,
  SimpleRouteJson,
  Trace,
  Via,
  Wire,
} from "../lib/types"
import { nativeValidationSrj } from "./fixtures/expect-completed-routing"

const wire = (x: number, y: number, layer = "top"): Wire => ({
  route_type: "wire",
  x,
  y,
  layer,
  width: 0.15,
})

const via = (x: number, from_layer: string, to_layer: string): Via => ({
  route_type: "via",
  x,
  y: 0,
  from_layer,
  to_layer,
  via_diameter: 0.3,
  via_hole_diameter: 0.15,
})

function testRoute(endLayer: string) {
  const start = { ...wire(0, 0), start_pcb_port_id: "signal_a" }
  const end = { ...wire(10, 0, endLayer), end_pcb_port_id: "signal_b" }
  const route: Trace["route"] = [
    start,
    wire(2, 0),
    via(2, "top", "bottom"),
    wire(2, 0, "bottom"),
    wire(4, 0, "bottom"),
    via(4, "bottom", "top"),
    wire(4, 0),
    wire(6, 0),
    via(6, "top", "bottom"),
    wire(6, 0, "bottom"),
    ...(endLayer === "top"
      ? [wire(8, 0, "bottom"), via(8, "bottom", "top"), wire(8, 0)]
      : []),
    end,
  ]
  const signal: Connection = {
    name: "signal",
    pointsToConnect: [
      { x: start.x, y: start.y, layer: start.layer, pcb_port_id: "signal_a" },
      { x: end.x, y: end.y, layer: end.layer, pcb_port_id: "signal_b" },
    ],
  }
  return {
    layerCount: 2,
    minTraceWidth: 0.15,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -1, maxX: 11, minY: -3, maxY: 3 },
    connections: [signal],
    obstacles: [
      {
        center: { x: 3, y: 0 },
        width: 0.8,
        height: 0.8,
        layers: ["top"],
        connectedTo: [],
      },
      {
        center: { x: 5, y: 0 },
        width: 0.8,
        height: 0.8,
        layers: ["bottom"],
        connectedTo: [],
      },
    ],
    traces: [
      {
        type: "pcb_trace" as const,
        connection_name: "signal",
        pcb_trace_id: "signal",
        route,
      },
    ],
  } satisfies SimpleRouteJson
}

function validator(
  input: SimpleRouteJson,
): RouteViaOptimizationOptions["validate"] {
  const inputSrj = nativeValidationSrj(input)
  return (traces) => {
    const routedSrj = nativeValidationSrj({ ...input, traces: [...traces] })
    return (
      validateOriginalEndpointConnectivity({ inputSrj, routedSrj }).valid &&
      validateRoutedCopperDrc({ inputSrj, routedSrj, clearance: 0.1 }).valid
    )
  }
}

test("uses one planar span to bypass four vias and preserves terminal attachments", () => {
  const input = testRoute("top")
  const original = structuredClone(input)
  const result = optimizeRouteVias(input, { validate: validator(input) })
  expect(
    result[0].route.filter((point) => point.route_type === "via"),
  ).toHaveLength(0)
  expect(result[0].route[0]).toEqual(input.traces[0].route[0])
  expect(result[0].route.at(-1)).toEqual(input.traces[0].route.at(-1))
  expect(validator(input)(result)).toBe(true)
  expect(input).toEqual(original)
  expect(optimizeRouteVias(input, { validate: validator(input) })).toEqual(
    result,
  )
})

test("limits grid work independently of the number of candidate spans", () => {
  const input = testRoute("top")
  const validate = validator(input)
  for (const maxIterations of [-1, 1.5, Infinity, NaN]) {
    expect(() => optimizeRouteVias(input, { validate, maxIterations })).toThrow(
      "maxIterations",
    )
  }

  expect(() => optimizeRouteVias(input, { validate, gridStep: 0 })).toThrow(
    "gridStep",
  )
  // The top obstacle blocks the direct connector. On a half-width grid,
  // one attempt and one grid step cannot finish the detour.
  for (const maxIterations of [0, 1, 2]) {
    const search = optimizeRouteViasSteps(input, {
      validate,
      maxIterations,
      gridStep: input.minTraceWidth / 2,
    })
    for (let i = 0; i < maxIterations; i++)
      expect(search.next().done).toBe(false)
    expect(search.next()).toEqual({ done: true, value: input.traces })
  }
  input.obstacles = []
  expect(
    optimizeRouteVias(input, {
      validate: validator(input),
      maxIterations: 1,
    })[0].route,
  ).toEqual([input.traces[0].route[0], input.traces[0].route.at(-1)!])
})

test("rejects a sharp join and can still replace a wider span", () => {
  const input = testRoute("top")
  input.obstacles = []
  input.bounds.maxY = 5
  const trace = input.traces[0]
  const terminal = input.connections[0].pointsToConnect[1]
  terminal.x = terminal.y = 4
  trace.route = [
    ...trace.route.slice(0, 4),
    wire(2, 2, "bottom"),
    { ...via(2, "bottom", "top"), y: 2 },
    wire(2, 2),
    { ...wire(4, 4), end_pcb_port_id: terminal.pcb_port_id },
  ]
  // With both sites anchored to ports, the only bypass would introduce
  // a 90-degree turn at (2, 0) despite passing the copper clearance check.
  const anchored = structuredClone(input)
  Object.assign(anchored.traces[0].route[1], { end_pcb_port_id: "tap1" })
  Object.assign(anchored.traces[0].route[6], { start_pcb_port_id: "tap2" })
  expect(
    optimizeRouteVias(anchored, { validate: validator(anchored) }),
  ).toEqual(anchored.traces)
  const validate = validator(input)
  const [rerouted] = optimizeRouteVias(input, { validate })
  expect(rerouted.route).toEqual([trace.route[0], trace.route.at(-1)!])
})

test("clips the padded search area to the board edges", () => {
  const input = testRoute("top")
  const remainingVias = (searchPadding: number) => {
    const [trace] = optimizeRouteVias(input, {
      searchPadding,
      validate: validator(input),
    })
    return trace.route.filter((p) => p.route_type === "via").length
  }

  // The top-layer detour needs more than 0.5 mm on either side.
  expect(remainingVias(0.5)).toBe(2)
  expect(remainingVias(1)).toBe(0)
  input.bounds.minY = -0.5
  input.bounds.maxY = 0.5
  expect(remainingVias(1)).toBe(2)
})

test("uses one of the original drilled sites when the endpoints are on different layers", () => {
  const input = testRoute("bottom")
  const result = optimizeRouteVias(input, { validate: validator(input) })
  const vias = result[0].route.filter((point) => point.route_type === "via")
  expect(vias).toHaveLength(1)
  expect(input.traces[0].route).toContainEqual(vias[0])
  expect(validator(input)(result)).toBe(true)
})

test("honors the board audit and routes marked fixed or length constrained", () => {
  const input = testRoute("top")
  let candidateChecks = 0
  const result = optimizeRouteVias(input, {
    validate: (traces) => {
      candidateChecks++
      return traces === input.traces
    },
  })
  expect(candidateChecks).toBe(2)
  expect(result).toEqual(input.traces)

  const fixed = {
    ...input,
    traces: input.traces.map((trace) => ({ ...trace, isFixed: true })),
  }
  expect(optimizeRouteVias(fixed, { validate: validator(fixed) })).toEqual(
    fixed.traces,
  )

  const constrained = {
    ...input,
    buses: [{ busId: "timed", connectionNames: ["signal"], minLength: 10 }],
  }
  expect(
    optimizeRouteVias(constrained, { validate: validator(constrained) }),
  ).toEqual(constrained.traces)
})

test("shares a small search budget with a route after a blocked connection", () => {
  const input = testRoute("top")
  input.obstacles = [
    {
      center: { x: 5, y: 0 },
      width: 0.8,
      height: 6,
      layers: ["top"],
      connectedTo: [],
    },
  ]
  const blocked = input.traces[0]
  blocked.route = [
    wire(0, 0),
    wire(2, 0),
    via(2, "top", "bottom"),
    wire(2, 0, "bottom"),
    wire(8, 0, "bottom"),
    via(8, "bottom", "top"),
    wire(8, 0),
    wire(10, 0),
  ]
  input.connections.push({
    name: "clear",
    pointsToConnect: [
      { x: 0, y: 2, layer: "top" },
      { x: 4, y: 2, layer: "top" },
    ],
  })
  input.traces.push({
    type: "pcb_trace",
    pcb_trace_id: "clear",
    connection_name: "clear",
    route: [
      wire(0, 2),
      wire(1, 2),
      { ...via(1, "top", "bottom"), y: 2 },
      wire(1, 2, "bottom"),
      wire(3, 2, "bottom"),
      { ...via(3, "bottom", "top"), y: 2 },
      wire(3, 2),
      wire(4, 2),
    ],
  })
  const validate = validator(input)
  // The first route must not get a fresh budget for its grid, or the
  // next route a fresh budget after the first attempt.
  expect(optimizeRouteVias(input, { validate, maxIterations: 2 })).toEqual(
    input.traces,
  )
  const result = optimizeRouteVias(input, { validate, maxCandidates: 2 })
  expect(result[0]).toEqual(blocked)
  expect(
    result[1].route.filter((point) => point.route_type === "via"),
  ).toHaveLength(0)
  expect(validate(result)).toBe(true)
  // In the opposite order, the first direct edit survives exhaustion.
  input.connections.reverse()
  input.traces.reverse()
  const partial = optimizeRouteVias(input, { validate, maxIterations: 2 })
  expect(partial).toEqual([result[1], blocked])
})
