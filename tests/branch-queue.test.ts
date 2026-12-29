import { expect, test } from "bun:test"
import { BranchQueue } from "../lib/board-branches/branch-queue"

test("improving a frontier removes the stale entry and keeps its exact cost", () => {
  const queue = new BranchQueue(new Float64Array(10))
  queue.push(1, 8, 2000)
  queue.push(2, 5, 6)
  queue.push(1, 3.4, 4.4)
  queue.push(1, 3.1, 4.1)
  expect(queue.length).toBe(2)
  queue.pop()
  expect(queue.id).toBe(1)
  expect(queue.g).toBe(3.1)
  queue.clear()
  queue.push(2, 7, 8)
  queue.pop()
  expect(queue.g).toBe(7)
  expect(queue.length).toBe(0)
})
