import { expect, test } from "bun:test"
import { applyToPoint, rotateDEG } from "transformation-matrix"
import {
  routedPathIsSelfClear,
  tuningPathIsSelfClear,
} from "../lib/length-tuning"

test("octilinear forward bends and returning arms keep their clearance decision after rotation", (): void => {
  const forwardBend = [
    { x: 2.002, y: 4.9955 },
    { x: 2.8855, y: 4.9955 },
    { x: 2.932, y: 5.042 },
    { x: 3.0715, y: 5.042 },
    { x: 3.304, y: 4.8095 },
  ]
  expect(tuningPathIsSelfClear(forwardBend, 0.33)).toBe(false)
  const returningArm = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 0.05 },
    { x: 0, y: 0.05 },
  ]
  for (const angle of [0, 45, 90, 135, 180, 225, 270, 315]) {
    const rotation = rotateDEG(angle)
    expect(
      routedPathIsSelfClear(
        forwardBend.map((point) => applyToPoint(rotation, point)),
        0.33,
      ),
    ).toBe(true)
    expect(
      routedPathIsSelfClear(
        returningArm.map((point) => applyToPoint(rotation, point)),
        0.33,
      ),
    ).toBe(false)
  }
})
