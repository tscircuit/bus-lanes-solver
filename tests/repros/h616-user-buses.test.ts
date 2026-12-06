import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("H616 user bus request routes forward S-bends", async (): Promise<void> => {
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
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.title =
    "H616 native user bus request: all 52 terminal paths connected, DRC passed"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
