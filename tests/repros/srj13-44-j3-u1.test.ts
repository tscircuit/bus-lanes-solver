import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../../lib"
import buses from "../fixtures/srj13-44/buses.json"

// tscircuit/dataset-srj13@9f15a6d, example 44. The first signal lands on
// the last ball of the preceding row. Keep the original pad order and board.
test("SRJ13 example 44 crosses the U1 row boundary in J3 pin order", (): void => {
  const file = new URL(
    "../fixtures/srj13-44/example-44.json.gz",
    import.meta.url,
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  const names = new Set(buses[0].connectionNames)
  const input = {
    ...board,
    buses,
    connections: board.connections.filter((c) => names.has(c.name)),
  }
  expect(input.connections).toHaveLength(8)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.failureCode).toBe("bus_lane_violation")
  expect(solver.failed).toBe(true)
}, 120_000)
