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
import buses from "../fixtures/srj13-48/buses.json"

// dataset-srj13@9f15a6d, example 48. Six J3 signals land on one BGA
// row and the last two wrap to the opposite end of the next row.
test("SRJ13 example 48 routes J3 and U_AUX3 together at U1", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-48/example-48.json.gz",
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
  expect(input.connections).toHaveLength(14)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(solver.traces).toHaveLength(14)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }

  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.rects = graphics.rects?.filter(
    ({ center: { x, y } }) => x >= -18 && x <= 5 && y >= -14 && y <= 17,
  )
  graphics.points = []
  for (const circle of graphics.circles ?? []) {
    if (circle.fill === "transparent") circle.fill = "#db2777"
  }
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 1000,
    svgHeight: 1350,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
