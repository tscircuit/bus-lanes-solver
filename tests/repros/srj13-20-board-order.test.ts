import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type Bus,
  type Connection,
  type SimpleRouteJson,
} from "../../lib"
import buses from "../fixtures/srj13-20/buses.json"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// Keep the same 14 buses and all obstacles. Use each bus's first
// appearance in the board's connections instead of the fixture order.
test("SRJ13 example 20 routes when buses are declared in board order", async (): Promise<void> => {
  const file = new URL(
    "../fixtures/srj13-20/example-20.json.gz",
    import.meta.url,
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const ordered = new Set<Bus>()
  const connections: Connection[] = []
  for (const connection of board.connections) {
    const bus = buses.find((b) => b.connectionNames.includes(connection.name))
    if (!bus) continue
    ordered.add(bus)
    connections.push(connection)
  }
  const input = { ...board, buses: [...ordered], connections }
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  expect(input.buses).toHaveLength(14)
  expect(solver.traces).toHaveLength(121)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(2)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.points = []
  graphics.title = "SRJ13 example 20 · board order · 121 signals"
  await expect(
    getSvgFromGraphicsObject(graphics, {
      backgroundColor: "white",
      includeTextLabels: false,
      svgWidth: 2000,
      svgHeight: 1660,
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 120_000)
