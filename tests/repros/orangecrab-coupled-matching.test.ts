import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import { pairCouplingReports } from "../../lib/pair-coupling"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("OrangeCrab routes its coupled buses within the requested skew and gap", async (): Promise<void> => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/orangecrab-coupled-matching/input.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
    maxRoutingTimeMs: 120_000,
  })
  const preparedInput = structuredClone(solver.input)
  solver.solve()
  expect(input.connections).toHaveLength(49)
  expect(input.differentialPairs).toHaveLength(3)
  expectCompletedRouting(solver, preparedInput)
  expect(input).toEqual(original)
  expect(
    pairCouplingReports(input, solver.traces).every((report) => report.matched),
  ).toBe(true)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.title =
    "OrangeCrab Bus phase: 49/49 signals, DRC and requested skew/gap passed"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
