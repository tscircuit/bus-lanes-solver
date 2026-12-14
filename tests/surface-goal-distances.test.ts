import { expect, test } from "bun:test"
import { getSurfaceGoalDistances } from "../lib/surface-goal-distances"

test("goal distances reach the closest attachment without filling the space between attachments", () => {
  const columns = 37
  const rows = 29
  const step = 0.089
  const goals = [0, 17 + 8 * columns, 2 + 25 * columns, columns * rows - 1]
  const distances = getSurfaceGoalDistances({ columns, rows, step, goals })
  for (let cell = 0; cell < distances.length; cell++) {
    const expected = Math.min(
      ...goals.map((goal) => {
        const dx = Math.abs((cell % columns) - (goal % columns))
        const dy = Math.abs(
          Math.floor(cell / columns) - Math.floor(goal / columns),
        )
        return step * (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy))
      }),
    )
    expect(distances[cell]).toBeCloseTo(expected, 10)
  }
})
