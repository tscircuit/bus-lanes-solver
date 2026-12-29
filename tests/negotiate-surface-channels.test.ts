import { expect, test } from "bun:test"
import { negotiateSurfaceChannels } from "../lib/negotiate-surface-channels"
import { buildSurfaceChannelGrid } from "../lib/surface-channel-grid"
import type { SimpleRouteJson } from "../lib/types"

test("a timed lane crosses a direct control with one launch and one landing", () => {
  for (const layer of ["top", "bottom"]) {
    const input: SimpleRouteJson = {
      bounds: { minX: -5, maxX: 15, minY: -5, maxY: 15 },
      minTraceWidth: 0.15,
      minViaPadDiameter: 0.4,
      minTraceToPadEdgeClearance: 0.1,
      layerCount: 4,
      connections: [
        {
          name: "data",
          pointsToConnect: [
            { x: 1, y: 5, layer },
            { x: 9, y: 5, layer },
          ],
        },
        {
          name: "control",
          pointsToConnect: [
            { x: 5, y: 1, layer },
            { x: 5, y: 9, layer },
          ],
        },
      ],
      obstacles: [],
    }
    const before = structuredClone(input)
    const grid = buildSurfaceChannelGrid({
      input,
      connections: input.connections,
    })!
    const work = negotiateSurfaceChannels({
      grid,
      channels: [
        {
          connection: input.connections[0],
          carriers: [1],
          allowDirect: false,
          maxLength: 9,
          timing: { target: 8, slack: 0.5 },
        },
        {
          connection: input.connections[1],
          carriers: [1, 2, 3],
          allowDirect: true,
          maxLength: 9,
        },
      ],
    })
    let result = work.next()
    while (!result.done) result = work.next()
    expect(result.value).not.toBeNull()
    const [data, control] = result.value!
    const layers = data.cells.map(
      (cell) => grid.layers[Math.floor(cell / grid.area)],
    )
    const transitions = layers.filter(
      (name, i) => i === 0 || layers[i - 1] !== name,
    )
    expect(transitions).toEqual([
      layer,
      layer === "top" ? "bottom" : "top",
      layer,
    ])
    for (let i = 1; i < data.cells.length; i++) {
      if (layers[i] === layers[i - 1]) continue
      // The layer change must drill straight through at the same XY.
      expect(data.cells[i] % grid.area).toBe(data.cells[i - 1] % grid.area)
    }
    expect(control.cells.every((cell) => cell < grid.area)).toBe(true)
    grid.mark(data, -1)
    expect(grid.conflicts(data)).toBe(0)
    grid.mark(control, -1)
    expect(grid.occupancy.every((count) => count === 0)).toBe(true)
    expect(input).toEqual(before)
  }
})
