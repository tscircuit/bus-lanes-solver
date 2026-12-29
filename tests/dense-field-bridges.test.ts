import { expect, test } from "bun:test"
import { escapes, toP, type Position } from "../lib/dense-field/cuts"

test("shared contacts choose one reachable exit per bridge in the same flow", () => {
  // Two columns of drills block every left contact. The right contacts
  // still reach the perimeter without crossing the bridges.
  const bridges = Array.from({ length: 20 }, (_, i) => {
    const row = 3 + 2 * i
    return [toP(7, row), toP(9, row)]
  })
  const height = bridges.length + 2
  const reserved = new Set<Position>()
  for (let y = 2; y < 2 * height; y += 2) {
    reserved.add(toP(6, y))
    reserved.add(toP(8, y))
  }
  const field = { width: 7, height, contacts: bridges, bridges, reserved }
  const paths = escapes(field)
  expect(paths?.size).toBe(bridges.length)
  for (const [left, right] of bridges) {
    expect(paths?.has(left)).toBe(false)
    expect(paths?.has(right)).toBe(true)
  }

  // The first bridge now has no legal contact.
  reserved.add(toP(10, 2))
  reserved.add(toP(10, 4))
  expect(escapes(field)).toBeUndefined()
})
