import { expect, test } from "bun:test"
import { BranchQueue } from "../lib/board-branches/branch-queue"

test("opposite frontiers can reuse each other's cells on the next branch", () => {
  const distance = new Float64Array(10)
  const forward = new BranchQueue(distance)
  const reverse = new BranchQueue(distance, forward)
  forward.push(1, 3, 5)
  forward.push(2, 4, 5)
  reverse.push(7, 2, 5)
  reverse.push(8, 1, 5)
  forward.clear()
  reverse.clear()

  reverse.push(1, 2, 5)
  forward.push(8, 3, 5)
  expect(reverse.length).toBe(1)
  expect(forward.length).toBe(1)
  reverse.pop()
  forward.pop()
  expect(reverse.id).toBe(1)
  expect(forward.id).toBe(8)
})
