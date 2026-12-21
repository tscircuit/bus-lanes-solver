import { expect, test } from "bun:test"
import { GridHeap } from "../lib/grid-heap"

test("a canceled wide search leaves no stale priority when the grid is reused", () => {
  const queue = new GridHeap(8192)
  for (let id = 0; id < 8192; id++) queue.push(id, 0, id)
  for (let i = 0; i < 2048; i++) queue.pop()
  for (let id = 0; id < 2048; id++) queue.push(id, 1, 4)
  const bytes = queue.storageBytes
  for (const count of [1, 11, 1025, 4097, 8192]) {
    queue.clear()
    for (let id = count - 1; id >= 0; id--) queue.push(id, 1, 7)
    queue.push(count - 1, 1, 7)
    for (let id = count - 2; id >= 0; id--) {
      queue.pop()
      expect(queue.id).toBe(id)
    }
    queue.pop()
    expect(queue.id).toBe(count - 1)
    expect(queue.length).toBe(0)
    expect(queue.storageBytes).toBe(bytes)
  }
})
