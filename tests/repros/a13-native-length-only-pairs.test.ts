import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("A13 native length-only pairs route with the complete bus", async (): Promise<void> => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/a13-native-buses/input.srj.json.gz",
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
    "A13 native bus request: 94 terminal paths connected, physical checks passed"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
