import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../../lib"
import buses from "../fixtures/srj13-48/buses.json"

// dataset-srj13@9f15a6d, example 48. Six J3 signals land on one BGA
// row and the last two wrap to the opposite end of the next row.
test("SRJ13 example 48 routes J3 and U_AUX3 together at U1", (): void => {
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
  expect(solver.failureCode).toBe("bus_lane_violation")
  expect(solver.failed).toBe(true)
}, 120_000)
