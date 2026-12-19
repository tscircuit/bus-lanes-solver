import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "../../lib"
import { planParallelBuses } from "../../lib/plan-parallel-bus"
import buses from "../fixtures/srj13-41/buses.json"

// dataset-srj13@9f15a6d, example 41. J2 signals span three rows of U1.
test("SRJ13 example 41 routes J2 across three U1 ball rows", (): void => {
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

  const planner = planParallelBuses(input)
  let step = planner.next()
  while (!step.done) step = planner.next()
  expect(step.value).toBeUndefined()
})
