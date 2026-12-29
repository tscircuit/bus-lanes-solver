import { expect, test } from "bun:test"
import { isConvexOutline } from "../lib/is-convex-outline"

test("only a convex outline can certify an edge from its endpoints", () => {
  const ring = [
    { x: 0, y: 0 },
    { x: 2, y: 0 },
    { x: 3, y: 2 },
    { x: 1, y: 4 },
    { x: -1, y: 2 },
  ]
  expect(isConvexOutline(ring)).toBe(true)
  expect(isConvexOutline([...ring].reverse())).toBe(true)
  const star = [0, 2, 4, 1, 3].map((index) => ring[index])
  expect(isConvexOutline(star)).toBe(false)
  const notch = ring.slice()
  notch.splice(1, 0, { x: 1, y: 1 })
  expect(isConvexOutline(notch)).toBe(false)
  expect(isConvexOutline([...ring, ring[0]])).toBe(false)
})
