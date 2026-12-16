import { expect, test } from "bun:test"
import { optimizeRouteVias } from "../lib"
import { testRoute } from "./fixtures/via-optimization/test-route"
import { validator } from "./fixtures/via-optimization/validator"

test("a per-span limit keeps one signal's via savings from funding a detour on another", () => {
  const input = testRoute("top")
  input.obstacles[0].height = 4
  input.bounds.maxY = 7
  const clear = testRoute("top")
  const connection = clear.connections[0]
  const trace = clear.traces[0]
  connection.name = trace.connection_name = trace.pcb_trace_id = "clear"
  for (const point of connection.pointsToConnect) {
    point.y += 5
    point.pcb_port_id = "clear_" + point.pcb_port_id
  }
  for (const point of trace.route) point.y += 5
  Object.assign(trace.route[0], { start_pcb_port_id: "clear_signal_a" })
  Object.assign(trace.route.at(-1)!, { end_pcb_port_id: "clear_signal_b" })
  input.connections.unshift(connection)
  input.traces.unshift(trace)
  const options = { validate: validator(input), maxCandidates: 2 }
  const shared = optimizeRouteVias(input, options)
  const limited = optimizeRouteVias(input, { ...options, lengthBudget: "span" })
  expect(shared[0].route).toHaveLength(2)
  expect(shared[1].route.some((p) => p.route_type === "via")).toBe(false)
  expect(limited).toEqual([shared[0], input.traces[1]])
})
