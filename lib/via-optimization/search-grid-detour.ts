import { GridVisibilitySearch } from "../grid-visibility"
import { reduceOrdinaryTurns } from "../reduce-ordinary-turns"
import { surfaceBridgeGridStep } from "../route-surface-bridge"
import type { Point, Wire } from "../types"
import type { VectorScene } from "../vector-scene"
import {
  DENSE_GRID_CELLS,
  MAX_GRID_STEPS_PER_LEG,
  TARGET_GRID_CELLS,
} from "./constants"
import type { SearchBudget } from "./types"

export function* searchGridDetour({
  scene,
  start,
  end,
  gridStep,
  budget,
}: {
  scene: VectorScene
  start: Wire
  end: Wire
  gridStep?: number
  budget: SearchBudget
}): Generator<void, Point[] | undefined> {
  if (!budget.remaining) return undefined
  const { bounds } = scene.input

  // Use the existing lane grid, aligned to the first anchor. Keep the
  // physical limits on the scene even when the raster extends past them.
  const width = bounds.maxX - bounds.minX
  const height = bounds.maxY - bounds.minY
  // Halving the pitch quadruples raster work. Only use that resolution by
  // default when the smaller search area can absorb the extra cells.
  const denseStep = start.width / 2
  const useDenseGrid = width * height <= DENSE_GRID_CELLS * denseStep ** 2
  const step = surfaceBridgeGridStep(
    width,
    height,
    gridStep ?? (useDenseGrid ? denseStep : start.width),
    TARGET_GRID_CELLS,
  )
  if (!Number.isFinite(step)) return undefined
  const search = new GridVisibilitySearch(scene, start, end, [], 4, undefined, {
    bounds: {
      ...bounds,
      minX: start.x - Math.ceil((start.x - bounds.minX) / step) * step,
      minY: start.y - Math.ceil((start.y - bounds.minY) / step) * step,
    },
    step,
    allTerminalAttachments: true,
  })
  try {
    const limit = Math.min(budget.remaining, MAX_GRID_STEPS_PER_LEG)
    for (let i = 0; i < limit && !search.failed && !search.solved; i++) {
      budget.remaining--
      search.step()
      yield
    }
    if (!search.solved) return undefined
    return reduceOrdinaryTurns(search.result, scene)
  } finally {
    search.cancel()
  }
}
