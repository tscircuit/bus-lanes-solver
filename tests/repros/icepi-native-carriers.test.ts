import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

test("iCEPi routes its native bus on the permitted carriers", async (): Promise<void> => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      new Uint8Array(
        readFileSync(
          new URL(
            "../../repros/icepi-native-carriers/input.srj.json.gz",
            import.meta.url,
          ),
        ),
      ),
    ).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(input.connections).toHaveLength(50)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.title =
    "iCEPi: 50 native bus paths, connectivity and physical checks passed"
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
