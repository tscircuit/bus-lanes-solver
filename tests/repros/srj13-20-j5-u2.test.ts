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

// tscircuit/dataset-srj13@9f15a6d, example-20. Select J5 to U2
// (source_trace_150 through 166) as one bus and retain every obstacle.
test("SRJ13 example 20 routes the J5 to U2 pin bank", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-20-j5-u2/input.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  const starts: number[] = []
  const ends: number[] = []
  for (const trace of solver.traces) {
    const vias = trace.route.filter((p) => p.route_type === "via")
    expect(vias).toHaveLength(2)
    starts.push(vias[0].x)
    ends.push(vias[1].y)
    const lane = trace.route.filter(
      (p) => p.route_type === "wire" && p.layer === "bottom",
    )
    expect(lane).toHaveLength(4)
  }

  expect(new Set(starts).size).toBe(1)
  expect(new Set(ends).size).toBe(1)

  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  // Crop only the view so the 0.5 mm pin pitch is legible.
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= 8 && x <= 48 && y >= -8 && y <= 15,
  )
  graphics.points = []
  graphics.title = "SRJ13 example 20 · J5 to U2 · 17 signals"
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      includeTextLabels: false,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
