import { expect, test } from "bun:test"
import { LengthSearchFrontier } from "../lib/length-search-frontier"

test("typed frontier pops labels in priority, cost and insertion order", () => {
  let state = 5
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const frontier = new LengthSearchFrontier()
  for (let trial = 0; trial < 20; trial++) {
    frontier.clear()
    // Reference: every accepted label stays queued until popped or dominated.
    const queued: {
      node: number
      cost: number
      travelled: number
      priority: number
      sequence: number
      active: boolean
    }[] = []
    let sequence = 0
    for (let step = 0; step < 3000; step++) {
      if (random() < 0.6) {
        const node = Math.floor(random() * 200),
          cost = Math.floor(random() * 40) / 4,
          travelled = Math.floor(random() * 10),
          heuristic = Math.floor(random() * 8) / 2
        const same = queued.filter((label) => label.node === node)
        if (
          same.some(
            (label) =>
              label.cost <= cost + 1e-10 &&
              label.travelled <= travelled + 1e-10,
          )
        ) {
          frontier.add(node, cost, travelled, heuristic)
          continue
        }
        for (const label of same)
          if (
            cost <= label.cost + 1e-10 &&
            travelled <= label.travelled + 1e-10
          ) {
            label.active = false
            queued.splice(queued.indexOf(label), 1)
          }
        frontier.add(node, cost, travelled, heuristic)
        queued.push({
          node,
          cost,
          travelled,
          priority: cost + heuristic,
          sequence: sequence++,
          active: true,
        })
      } else {
        const label = frontier.pop()
        const pending = queued.filter((entry) => entry.active)
        pending.sort(
          (a, b) =>
            a.priority - b.priority ||
            b.cost - a.cost ||
            a.sequence - b.sequence,
        )
        const expected = pending[0]
        expect(label?.sequence).toBe(expected?.sequence)
        if (expected) expected.active = false
      }
    }
  }
})
