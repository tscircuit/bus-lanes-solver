import type { SurfaceBridgeOptions } from "./route-surface-bridge"
import type { Point } from "./types"

/** Congestion history at a board-world point on one search plane. */
export function getSurfaceHistoryPenalty({
  history,
  layer,
  point,
}: {
  history: SurfaceBridgeOptions["history"]
  layer: number
  point: Point
}): number {
  if (!history) return 0
  const columns =
    Math.ceil((history.bounds.maxX - history.bounds.minX) / history.step) + 1
  const rows =
    Math.ceil((history.bounds.maxY - history.bounds.minY) / history.step) + 1
  const x = Math.round((point.x - history.bounds.minX) / history.step)
  const y = Math.round((point.y - history.bounds.minY) / history.step)
  if (x < 0 || x >= columns || y < 0 || y >= rows) return 0
  return history.values[layer]?.[x + y * columns] ?? 0
}
