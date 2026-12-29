import { expect, test } from "bun:test"
import { BoardGrid } from "../lib/board-branches/board-grid"
import { collectTrees } from "../lib/board-branches/connection-trees"
import { shortenBranchBends } from "../lib/board-branches/shorten-branch-bends"
import { joinedSignalGeometryIsValid } from "../lib/joined-signal-geometry"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("a single slanted wire from a branch tap to a via keeps both endpoints", () => {
  const start = { x: 0.95, y: 1.2, layer: "bottom", pcb_port_id: "tap" }
  const end = { x: 1.4, y: 1, layer: "top", pcb_port_id: "end" }
  const input: SimpleRouteJson = {
    bounds: { minX: 0, minY: 0, maxX: 3, maxY: 3 },
    layerCount: 2,
    minTraceWidth: 0.1,
    defaultObstacleMargin: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.15,
    connections: [{ name: "net", pointsToConnect: [start, end] }],
    obstacles: [start, end].map((center) => ({
      type: "rect",
      center,
      width: 0.1,
      height: 0.1,
      layers: [center.layer],
      connectedTo: ["tap", "end"],
    })),
  }
  const grid = new BoardGrid(input)
  const board = collectTrees(grid, [])!
  const site = grid.cell({ x: 1, y: 1 })
  const trace: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "branch",
    connection_name: "net",
    route: [
      { route_type: "wire", width: 0.1, ...start },
      grid.wire(site + grid.area),
      grid.via(site),
      grid.wire(site),
      grid.wire(grid.cell(end)),
    ],
  }
  const traces = [trace]
  expect(joinedSignalGeometryIsValid({ input, trace })).toBe(false)
  shortenBranchBends({
    input,
    traces,
    fixedCount: 0,
    treeByName: board.treeByName,
  })
  expect(joinedSignalGeometryIsValid({ input, trace: traces[0] })).toBe(true)
  expect(traces[0].route[0]).toMatchObject({ x: start.x, y: start.y })
  expect(traces[0].route.find((p) => p.route_type === "via")).toEqual(
    grid.via(site),
  )
})
