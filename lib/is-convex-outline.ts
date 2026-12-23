import type { Point } from "./types"

/** Require consistent turns and one full winding. Stars can pass the turn test alone. */
export function isConvexOutline(ring: Point[]): boolean {
  if (ring.length < 3) return false
  let turn = 0
  let upwardCrossings = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const c = ring[(i + 2) % ring.length]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const nextX = c.x - b.x
    const nextY = c.y - b.y
    const cross = dx * nextY - dy * nextX
    if (!Number.isFinite(cross)) return false
    if (cross === 0 && dx * nextX + dy * nextY <= 0) return false
    if (turn && turn * cross < 0) return false
    if (cross) turn = Math.sign(cross)
    if (dy <= 0 && nextY > 0) upwardCrossings++
  }
  return turn !== 0 && upwardCrossings === 1
}
