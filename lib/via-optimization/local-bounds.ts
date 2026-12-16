import { boundsIntersection, getBoundsFromPoints } from "@tscircuit/math-utils"
import type { Board, RoutePoint } from "./types"

export function localBounds({
  board,
  span,
  padding,
}: {
  board: Board
  span: RoutePoint[]
  padding?: number
}) {
  if (padding === undefined) return board.bounds
  const bounds = getBoundsFromPoints(span)
  if (!bounds) return null
  return boundsIntersection(board.bounds, {
    minX: bounds.minX - padding,
    maxX: bounds.maxX + padding,
    minY: bounds.minY - padding,
    maxY: bounds.maxY + padding,
  })
}
