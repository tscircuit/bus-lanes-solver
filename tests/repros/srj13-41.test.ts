import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import buses from "../fixtures/srj13-41/buses.json"

// dataset-srj13@9f15a6d, example 41. J2 signals span three rows of U1.
test("SRJ13 example 41 routes J2 across three U1 ball rows", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-41/example-41.json.gz",
    import.meta.url,
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const names = new Set(buses.flatMap((bus) => bus.connectionNames))
  const input = {
    ...board,
    buses,
    connections: board.connections.filter((c) => names.has(c.name)),
  }
  expect(input.connections).toHaveLength(17)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(17)
  expect(new Set(solver.traces.map((trace) => trace.source_trace_id))).toEqual(
    names,
  )
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }

  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -10 && x <= 9 && y >= -10 && y <= 12,
  )
  graphics.points = []
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 1080,
    svgHeight: 1260,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
