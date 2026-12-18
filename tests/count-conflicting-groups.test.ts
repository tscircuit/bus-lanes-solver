import { expect, test } from "bun:test"
import { CopperConflictIndex } from "../lib/copper-conflict-index"
import type { Copper } from "../lib/vector-scene"

test("shared broad phase counts the same conflicting groups as one query per group", () => {
  let state = 91
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32
  const copper = (owner: string): Copper => {
    const x = random() * 20 - 10,
      y = random() * 20 - 10
    return {
      a: { x, y },
      b:
        random() < 0.2
          ? { x, y }
          : { x: x + random() * 2 - 1, y: y + random() * 2 - 1 },
      radius: random() * 0.15,
      layer: random() < 0.7 ? "inner1" : "top",
      owners: random() < 0.1 ? [owner, "shared"] : [owner],
    }
  }
  for (let trial = 0; trial < 60; trial++) {
    const groups = Array.from(
      { length: 5 + Math.floor(random() * 30) },
      (_, g) =>
        Array.from({ length: 1 + Math.floor(random() * 60) }, () =>
          copper(`group_${g}`),
        ),
    )
    const shared = new CopperConflictIndex(),
      separate = new CopperConflictIndex()
    for (let query = 0; query < 5; query++) {
      const first = Array.from({ length: 1 + Math.floor(random() * 120) }, () =>
        copper(random() < 0.05 ? "group_1" : "candidate"),
      )
      const clearance = random() * 0.2
      expect(shared.countConflictingGroups({ first, groups, clearance })).toBe(
        groups.filter((group) =>
          separate.firstConflict(first, group, clearance),
        ).length,
      )
    }
  }
})
