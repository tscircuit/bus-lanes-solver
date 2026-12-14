import { getSuppliedTerminalLayers } from "./get-supplied-terminal-layers"
import { length } from "./geometry"
import type { Connection, Point, SimpleRouteJson, Terminal } from "./types"
import type { VectorScene } from "./vector-scene"
import { connectors } from "./vector-visibility"

type SurfaceGridCellId = number

/** Attach board-world terminals (mm, +X right, +Y up) to one routing plane. */
export function getSurfaceTerminalAttachments({
  input,
  connection,
  anchors,
  layer,
  scene,
  grid,
  reverse,
}: {
  input: SimpleRouteJson
  connection: Connection
  anchors: Terminal[]
  layer: string
  scene: VectorScene
  grid: {
    minX: number
    minY: number
    columns: number
    rows: number
    step: number
  }
  reverse: boolean
}): Map<SurfaceGridCellId, Point[]> {
  const attachments = new Map<SurfaceGridCellId, Point[]>()
  const { minX, minY, columns, rows, step } = grid
  for (const anchor of anchors) {
    const layers = getSuppliedTerminalLayers({
      input,
      connection,
      terminal: anchor,
    }) ?? [anchor.layer]
    if (!layers.includes(layer)) continue
    const cx = Math.round((anchor.x - minX) / step)
    const cy = Math.round((anchor.y - minY) / step)
    for (let dx = -4; dx <= 4; dx++) {
      for (let dy = -4; dy <= 4; dy++) {
        const x = cx + dx
        const y = cy + dy
        if (x < 0 || x >= columns || y < 0 || y >= rows) continue
        const cell = x + y * columns
        const at = {
          x: minX + (cell % columns) * step,
          y: minY + Math.floor(cell / columns) * step,
        }
        const path = connectors(reverse ? at : anchor, reverse ? anchor : at)
          .sort((a, b) => length(a) - length(b))
          .find((candidate) => scene.pathVisible(candidate))
        if (
          path &&
          (!attachments.has(cell) ||
            length(path) < length(attachments.get(cell)!))
        )
          attachments.set(cell, path)
      }
    }
  }
  return attachments
}
