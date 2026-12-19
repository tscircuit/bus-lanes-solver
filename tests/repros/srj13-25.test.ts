import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "../../lib"
import { planParallelBuses } from "../../lib/plan-parallel-bus"
import buses from "../fixtures/srj13-25/buses.json"

// dataset-srj13@9f15a6d has no bus declarations. Keep all 795 obstacles
// and request the 12 selected buses together so they share routing space.
test("SRJ13 example 25 cannot fit all 12 buses together", (): void => {
  const file = new URL(
    "../fixtures/srj13-25/example-25.json.gz",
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
  expect(input.connections).toHaveLength(126)

  const planner = planParallelBuses(input)
  let step = planner.next()
  while (!step.done) step = planner.next()
  expect(step.value).toBeUndefined()
}, 120_000)
