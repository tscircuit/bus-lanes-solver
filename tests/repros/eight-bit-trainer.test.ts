import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// Captured from Core's repro-bus-target-length-ignored.test.tsx.
// D0–D7 have a 50 ± 0.5 mm target and a 0.1 mm skew limit.
test("the eight-bit trainer keeps its lane order through length tuning", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/eight-bit-trainer.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(8)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.points = []
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      includeTextLabels: false,
      svgWidth: 1000,
      svgHeight: 460,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
