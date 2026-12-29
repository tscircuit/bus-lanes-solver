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

// tscircuit/dataset-srj13@9f15a6d, example 42. Keep the J3 to U1
// signals (source_trace_310 through 312) and all 468 board obstacles.
test("J3 to U1 lands the via row between the BGA pads", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-42-j3-u1/input.srj.json.gz",
    import.meta.url,
  )
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(3)
  for (const trace of solver.traces) {
    const vias = trace.route.filter((p) => p.route_type === "via")
    expect(vias).toHaveLength(2)
    const pad = trace.route.at(-1)!
    expect(Math.abs(vias[1].x - pad.x)).toBeCloseTo(0.4, 6)
    expect(Math.abs(vias[1].y - pad.y)).toBeCloseTo(0.4, 6)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -10 && x <= 2 && y >= -16 && y <= 2,
  )
  // Make the via annuli visible at the scale of the BGA pads.
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  graphics.points = []
  graphics.title = "SRJ13 example 42 · J3 to U1 · 0.8 mm BGA pitch"
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 800,
    svgHeight: 1120,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
