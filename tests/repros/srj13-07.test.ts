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
import buses from "../fixtures/srj13-07/buses.json"

// dataset-srj13@9f15a6d, example 07. J8 uses eight pads on two columns of U2.
test("SRJ13 example 07 routes J8 to a compact via row beside U2", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-07/example-07.json.gz",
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
  expect(input.connections).toHaveLength(8)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(8)
  expect(new Set(solver.traces.map((trace) => trace.source_trace_id))).toEqual(
    names,
  )
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }

  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -19 && x <= 16 && y >= -6 && y <= 44,
  )
  graphics.points = []
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 820,
    svgHeight: 1350,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
