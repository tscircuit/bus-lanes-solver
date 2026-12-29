import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { parallelSpans } from "../lib/parallel-spans"

test("a straight bank can pass a drill keepout but cannot cross blocked copper", () => {
  const grid = new BoardGrid({
    layerCount: 2,
    minTraceWidth: 1,
    minViaPadDiameter: 3.5,
    defaultObstacleMargin: 0.5,
    bounds: { minX: 0, maxX: 12, minY: 0, maxY: 8 },
    connections: [],
    obstacles: [],
  })
  const pins = [2, 6].map((y) => {
    const from = { x: 1, y, layer: "top" }
    const to = { x: 11, y, layer: "top" }
    const connection = { name: `D${y}`, pointsToConnect: [from, to] }
    return { from, to, connection }
  })
  // The only legal drills are at the two ends of each bottom track.
  grid.blocked.fill(-1, grid.area)
  for (const { from, to } of pins) {
    grid.blocked.fill(
      0,
      grid.area + grid.cell(from),
      grid.area + grid.cell(to) + 1,
    )
    grid.blocked[grid.vias + grid.cell(from)] = 0
    grid.blocked[grid.vias + grid.cell(to)] = 0
  }
  const scan = () => {
    const spans = parallelSpans({ grid, pins })
    let result = spans.next()
    while (!result.done) result = spans.next()
    return result.value
  }
  expect(scan().map((span) => span.stride)).toEqual([
    4 * grid.width,
    -4 * grid.width,
  ])
  grid.blocked[grid.area + grid.cell({ x: 6, y: 6 })] = -1
  expect(scan()).toEqual([])
})
