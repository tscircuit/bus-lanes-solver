import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { convertSrjToGraphicsObject } from "@tscircuit/capacity-autorouter"
import { BusLanesPipelineSolver } from "../lib"
import { getEscapeSiteReservations } from "../lib/escape-site-reservations"
import { getPendingBranchApproaches } from "../lib/pending-via-sites"
import { length } from "../lib/geometry"
import type { SimpleRouteJson, Terminal } from "../lib/types"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

test("Glider keeps pending passive approaches while choosing shorter carriers", async () => {
  const input: SimpleRouteJson = await Bun.file(
    new URL("./fixtures/glider-native-ddr.srj.json", import.meta.url),
  ).json()
  const resetPad = input.obstacles.find(
    (pad) => pad.connectedTo[0] === "pcb_smtpad_91",
  )!
  expect(
    getEscapeSiteReservations(input).some(
      (reservation) =>
        reservation.connectedTo.includes("pcb_port_91") &&
        Math.hypot(
          reservation.center.x - resetPad.center.x,
          reservation.center.y - resetPad.center.y,
        ) < 0.8,
    ),
  ).toBe(true)
  // Core couples these pairs and completes the passive branches afterward.
  input.differentialPairs = input.differentialPairs!.map((pair) => ({
    ...pair,
    traceGap: 0.11,
    maxUncoupledLength: 7.5,
  }))
  input.pendingRoutingAccess = [
    {
      connections: [
        ["source_trace_28", 354, 61],
        ["source_net_1", 358, 160],
        ["source_net_2", 359, 161],
        ["source_net_3", 356, 163, 91],
      ].map(([name, ...ids]) => ({
        name: String(name),
        width:
          name === "source_net_1" || name === "source_net_2" ? 0.11 : 0.127,
        pointsToConnect: ids.map((id) => {
          const port = `pcb_port_${id}`
          const pad = input.obstacles.find(
            (obstacle) =>
              (
                obstacle as typeof obstacle & {
                  circuitJsonMetadata?: { pcb_port_id?: string }
                }
              ).circuitJsonMetadata?.pcb_port_id === port,
          )!
          return {
            ...pad.center,
            layer: pad.layers[0],
            pcb_port_id: port,
          } satisfies Terminal
        }),
      })),
    },
  ]
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(structuredClone(input), {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  const prepared = structuredClone(solver.input)
  solver.solve()
  expectCompletedRouting(solver, prepared)
  const output = solver.getOutput()
  const data3 = output.traces.filter(
    (trace) => trace.connection_name === "source_trace_38",
  )
  expect(
    data3.reduce((sum, trace) => sum + length(trace.route), 0),
  ).toBeLessThan(25)
  const approaches = getPendingBranchApproaches({
    ...input,
    traces: output.traces,
  })
  expect(
    approaches.some(
      (trace) => trace.pcb_trace_id === "pending_branch_approach_pcb_port_358",
    ),
  ).toBe(true)
  expect(input).toEqual(original)
  await expect(
    getSvgFromGraphicsObject(
      convertSrjToGraphicsObject({
        ...output,
        obstacles: output.obstacles.map((obstacle) => ({
          ...obstacle,
          type: "rect" as const,
        })),
        traces: output.traces.map((trace) => {
          if (!trace.connection_name)
            throw Error("Completed trace has no connection name")
          return { ...trace, connection_name: trace.connection_name }
        }),
      }),
      { backgroundColor: "white" },
    ),
  ).toMatchSvgSnapshot(import.meta.path)
})
