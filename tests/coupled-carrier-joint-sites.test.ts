import { expect, test } from "bun:test"
import { distance, length } from "../lib/geometry"
import { routeCoupledCarriers } from "../lib/route-coupled-carriers"
import { createBlockedPairsBoard } from "./fixtures/blocked-pairs-board"

test("pairs that block each other move their vias instead of taking a detour", () => {
  const input = createBlockedPairsBoard()

  const routing = routeCoupledCarriers(input, [])
  let state = routing.next()
  while (!state.done) state = routing.next()

  expect(state.value).toHaveLength(6)
  for (const { connection_name, route } of state.value) {
    const { pointsToConnect } = input.connections.find(
      (connection) => connection.name === connection_name,
    )!
    const direct = distance(pointsToConnect[0], pointsToConnect[1])
    expect(length(route)).toBeLessThan(1.3 * direct)
  }
})
