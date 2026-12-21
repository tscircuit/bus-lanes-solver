import { MAX_GRID_CELLS } from "./board-branches/board-grid"
import type { GridBank } from "./multi-row-bank"

type SurfaceLayout = string
export type LandingSites = string

interface Layout {
  blocked: Int32Array
  failed: Set<LandingSites>
}

function sameSurface(saved: Int32Array, current: Int32Array): boolean {
  for (let i = 0; i < saved.length; i++) {
    if (saved[i] !== current[i]) return false
  }
  return true
}

// Different bank orders can leave the same window around a package.
// Reuse failed grid negotiations only. A successful path must still pass
// the continuous geometry checks against the current copper.
export class FailedSurfaceRows {
  private readonly layouts = new Map<SurfaceLayout, Layout>()
  private cells = 0

  forBank({
    grid,
    fixed,
    starts,
    trees,
  }: Pick<GridBank, "grid" | "fixed" | "starts" | "trees">):
    | Set<LandingSites>
    | undefined {
    const { width, area, step, diameter, clearance } = grid
    const owners = trees.map((tree) => tree.id)
    const key = [
      width,
      area,
      step,
      diameter,
      clearance,
      ...starts,
      ...owners,
    ].join(",")
    const previous = this.layouts.get(key)
    // This walk cannot change layers. Compare every cell on the top plane,
    // including the owner of each pad and pre-existing wire.
    if (previous) {
      if (sameSurface(previous.blocked, fixed)) return previous.failed
      return
    }
    // Keep the first layout for each bank, up to one full grid per solve.
    if (this.cells + area > MAX_GRID_CELLS) return
    const failed = new Set<LandingSites>()
    this.layouts.set(key, { blocked: fixed.slice(0, area), failed })
    this.cells += area
    return failed
  }
}
