import type { BoardGrid, Cell } from "./board-branches/board-grid"
import { pointSegmentDistanceToPoints } from "./geometry"
import type { Obstacle, Point, Trace } from "./types"

type ComponentId = string
type Axis = "x" | "y"
export interface AccessWindow {
  pads: Point[]
  center: Cell
  width: number
  height: number
  direction: number
  reach: number
}

function crossingAxis(
  traces: Trace[],
  center: Point,
  radius: number,
): Axis | undefined {
  for (const trace of traces) {
    const start = trace.route[0],
      end = trace.route.at(-1)!
    for (let i = 1; i < trace.route.length; i++) {
      const point = trace.route[i]
      if (point.route_type === "via") break
      if (
        pointSegmentDistanceToPoints(center, trace.route[i - 1], point) > radius
      )
        continue
      if (Math.abs(start.x - end.x) > Math.abs(start.y - end.y)) return "x"
      return "y"
    }
  }
}

// When a carrier covers a whole package, individually reachable terminals
// can share a single narrow exit. Leave a surface channel from the package
// to the nearest through site on either side of the crossing.
export function surfaceAccessWindows({
  grid,
  pending,
  traces,
}: {
  grid: BoardGrid
  pending: Set<Cell>
  traces: Trace[]
}): AccessWindow[] {
  const groups = new Map<ComponentId, Obstacle[]>()
  for (const pad of grid.input.obstacles) {
    if (!pad.componentId) continue
    const group = groups.get(pad.componentId) ?? []
    group.push(pad)
    groups.set(pad.componentId, group)
  }
  const result: AccessWindow[] = []
  const space = grid.diameter + grid.clearance
  const neighborhood = grid.offsets(space * 2)
  for (const group of groups.values()) {
    const pads = group.map((p) => p.center)
    if (!pads.every((p) => pending.has(grid.cell(p)))) continue
    const xs = pads.map((p) => p.x),
      ys = pads.map((p) => p.y)
    const x = (Math.min(...xs) + Math.max(...xs)) / 2
    const y = (Math.min(...ys) + Math.max(...ys)) / 2
    const w = Math.max(...xs) - x,
      h = Math.max(...ys) - y
    if (!w || !h) continue
    const center = grid.cell({ x, y })
    if (!pads.some((p) => grid.cell(p) === center)) continue
    if (
      pads.some((p) =>
        neighborhood.some(
          (d) => grid.blocked[grid.cell(p) + d + grid.vias] === 0,
        ),
      )
    )
      continue
    const axis = crossingAxis(traces, { x, y }, Math.min(w, h))
    if (!axis) continue
    const margin = space + grid.clearance
    const track = grid.step + grid.clearance
    const halfWidth = Math.max(
      ...group.map((p) => Math.abs(p.center.x - x) + p.width / 2),
    )
    const halfHeight = Math.max(
      ...group.map((p) => Math.abs(p.center.y - y) + p.height / 2),
    )
    const width = Math.ceil(
      (halfWidth + margin + (axis === "y" ? track : 0)) / grid.step - 1e-7,
    )
    const height = Math.ceil(
      (halfHeight + margin + (axis === "x" ? track : 0)) / grid.step - 1e-7,
    )
    const step = axis === "x" ? grid.width : 1
    const run = axis === "x" ? height : width
    for (let i = run; i <= run * 2; i++) {
      const direction = [step, -step].find((d) => {
        const site = center + i * d
        if (Math.abs(d) === 1 && grid.y(site) !== grid.y(center)) return false
        return (
          site >= 0 && site < grid.area && grid.blocked[grid.vias + site] === 0
        )
      })
      if (!direction) continue
      const reach = i - Math.ceil(space / grid.step)
      result.push({ pads, center, width, height, direction, reach })
      break
    }
  }
  return result
}

export function reserveAccessWindow(
  grid: BoardGrid,
  window: AccessWindow,
): void {
  const { center, width, height, direction, reach } = window
  const left = direction === -1 ? Math.max(width, reach) : width
  const right = direction === 1 ? Math.max(width, reach) : width
  const bottom = direction === -grid.width ? Math.max(height, reach) : height
  const top = direction === grid.width ? Math.max(height, reach) : height
  const x = grid.x(center)
  const y = grid.y(center)
  const start = Math.max(0, x - left)
  const end = Math.min(grid.width, x + right + 1)
  for (
    let row = Math.max(0, y - bottom);
    row <= Math.min(y + top, grid.height - 1);
    row++
  ) {
    grid.blocked.fill(-1, row * grid.width + start, row * grid.width + end)
  }
}
