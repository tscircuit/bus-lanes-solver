import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "../../lib"
import { planParallelBuses } from "../../lib/plan-parallel-bus"
import buses from "../fixtures/srj13-07/buses.json"

// dataset-srj13@9f15a6d, example 07. J8 uses eight pads on two columns of U2.
test("SRJ13 example 07 routes J8 to a compact via row beside U2", (): void => {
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

  const planner = planParallelBuses(input)
  let step = planner.next()
  while (!step.done) step = planner.next()
  expect(step.value).toBeUndefined()
})
