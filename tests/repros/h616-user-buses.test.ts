import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import type { SimpleRouteJson } from "../../lib/types"
import { pairCouplingReports } from "../../lib/pair-coupling"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// The original Core request includes byte skew, bounded pairs and future taps.
test("H616 user buses retain matching and coupling with existing fanouts", async (): Promise<void> => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/h616-user-buses/input.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const before = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  solver.solve()
  // Automatic future-pad reservations append keepouts to the owned request.
  expect(solver.input.obstacles.slice(0, before.obstacles.length)).toEqual(
    before.obstacles,
  )
  expectCompletedRouting(solver, {
    ...before,
    obstacles: solver.input.obstacles,
  })
  expect(input).toEqual(before)
  expect(
    pairCouplingReports(input, solver.traces).every((pair) => pair.matched),
  ).toBe(true)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.title =
    "H616 native user bus request: 52 paths connected; matching, coupling and DRC passed"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
