import { expect, test } from "bun:test"
import { optimizeRouteVias } from "../lib"
import { optimizeRouteViasSteps } from "../lib/optimize-route-vias"
import { testRoute } from "./fixtures/via-optimization/test-route"
import { validator } from "./fixtures/via-optimization/validator"
import { via } from "./fixtures/via-optimization/via"
import { wire } from "./fixtures/via-optimization/wire"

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

test.each([-1, 1.5, Infinity, NaN])(
  "rejects maxIterations of %d",
  (maxIterations) => {
    const input = testRoute("top")
    expect(() =>
      optimizeRouteVias(input, { validate: validator(input), maxIterations }),
    ).toThrow("maxIterations")
  },
)

test("rejects a zero grid step", () => {
  const input = testRoute("top")
  const validate = validator(input)
  expect(() => optimizeRouteVias(input, { validate, gridStep: 0 })).toThrow(
    "gridStep",
  )
})

test.each([0, 1, 2])(
  "stops a blocked detour after %i iterations",
  (maxIterations) => {
    const input = testRoute("top")
    // The top obstacle blocks the direct connector. On a half-width grid,
    // one attempt and one grid step cannot finish the detour.
    const search = optimizeRouteViasSteps(input, {
      validate: validator(input),
      maxIterations,
      gridStep: input.minTraceWidth / 2,
    })
    const steps = Array.from(
      { length: maxIterations },
      () => search.next().done,
    )
    expect(steps).toEqual(Array(maxIterations).fill(false))
    expect(search.next()).toEqual({ done: true, value: input.traces })
  },
)

test("a visible connector needs just one iteration", () => {
  const input = testRoute("top")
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
    wire([2, 2], "bottom"),
    via([2, 2], "bottom"),
    wire([2, 2]),
    { ...wire([4, 4]), end_pcb_port_id: terminal.pcb_port_id },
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

test("keeps the vias when a legal bypass adds too much copper", () => {
  const input = testRoute("top")
  const bypass = () =>
    optimizeRouteVias(input, { validate: validator(input), maxCandidates: 1 })

  // A 4 mm obstacle leaves space to route around it, but the bypass
  // would cost more than the four saved 0.3 mm pad diameters.
  input.obstacles[0].height = 4
  expect(bypass()).toEqual(input.traces)
  input.obstacles[0].height = 0.8
  expect(bypass()[0].route.some((p) => p.route_type === "via")).toBe(false)
})

// The top-layer detour needs more than 0.5 mm on either side.
test.each([
  { padding: 0.5, boardHalfHeight: 3, vias: 2 },
  { padding: 1, boardHalfHeight: 3, vias: 0 },
  { padding: 1, boardHalfHeight: 0.5, vias: 2 },
])(
  "clips a padded search to the board edges %j",
  ({ padding, boardHalfHeight, vias }) => {
    const input = testRoute("top")
    input.bounds.minY = -boardHalfHeight
    input.bounds.maxY = boardHalfHeight
    const [trace] = optimizeRouteVias(input, {
      searchPadding: padding,
      validate: validator(input),
    })
    expect(
      trace.route.filter((point) => point.route_type === "via"),
    ).toHaveLength(vias)
  },
)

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
    wire([0, 0]),
    wire([2, 0]),
    via([2, 0], "top"),
    wire([2, 0], "bottom"),
    wire([8, 0], "bottom"),
    via([8, 0], "bottom"),
    wire([8, 0]),
    wire([10, 0]),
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
      wire([0, 2]),
      wire([1, 2]),
      via([1, 2], "top"),
      wire([1, 2], "bottom"),
      wire([3, 2], "bottom"),
      via([3, 2], "bottom"),
      wire([3, 2]),
      wire([4, 2]),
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
