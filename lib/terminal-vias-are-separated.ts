import type { GridRoutingAccess } from "./grid-visibility"
import type { LengthSearchLabel } from "./length-search-frontier"
import type { Point } from "./types"

/** Search labels reference board-world grid points in mm (+X right, +Y up).
 * Keep distinct terminal drill holes separated across the shared carrier. */
export function terminalViasAreSeparated({
  label,
  point,
  startStage,
  goalStage,
  cellCount,
  firstViaCells,
  grid,
  minimumViaSpacing,
}: {
  label: LengthSearchLabel
  point: Point
  startStage: number
  goalStage: number
  cellCount: number
  firstViaCells: WeakMap<LengthSearchLabel, number>
  grid: Pick<GridRoutingAccess, "point">
  minimumViaSpacing: number
}): boolean {
  if (
    startStage !== 0 ||
    goalStage !== 2 ||
    Math.floor(label.node / cellCount) !== 1
  )
    return true
  let ancestor = label
  const uncached: LengthSearchLabel[] = []
  while (
    !firstViaCells.has(ancestor) &&
    ancestor.parent &&
    Math.floor(ancestor.parent.node / cellCount) === 1
  ) {
    uncached.push(ancestor)
    ancestor = ancestor.parent
  }
  const firstCell = firstViaCells.get(ancestor) ?? ancestor.node % cellCount
  firstViaCells.set(ancestor, firstCell)
  for (const visited of uncached) firstViaCells.set(visited, firstCell)
  const first = grid.point(firstCell)
  return (
    Math.hypot(point.x - first.x, point.y - first.y) >= minimumViaSpacing - 1e-8
  )
}
