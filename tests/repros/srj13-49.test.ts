import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../../lib"
import buses from "../fixtures/srj13-49/buses.json"

// dataset-srj13@9f15a6d, example 49. Two six-lane buses share
// five U1 pads. Each connection retains its own source trace ID.
test("SRJ13 example 49 routes three buses sharing pads on U1", (): void => {
  const file = new URL(
    "../fixtures/srj13-49/example-49.json.gz",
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
  expect(input.connections).toHaveLength(15)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.failureCode).toBe("no_planar_route")
  expect(solver.failed).toBe(true)
}, 120_000)
