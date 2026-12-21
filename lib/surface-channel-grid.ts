import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { signalWidth } from "./repair-bus-dogbones"
import { surfaceBridgeGridStep } from "./route-surface-bridge"
import type { Connection, Point, SimpleRouteJson } from "./types"
import { copperTooClose, fixedCopper } from "./vector-scene"

export interface ChannelPath {
  cells: number[]
  footprint: Int32Array
}

/** One occupancy plane per copper layer, plus one for through holes.
 * An occupancy count represents distinct signals, never adjacent samples
 * of the same wire. Exact vector clearance is checked after negotiation. */
export class SurfaceChannelGrid {
  readonly area: number
  readonly drills: number
  readonly size: number
  readonly fixed: Int32Array
  readonly occupancy: Int32Array
  readonly history: Float32Array
  readonly pitch: number
  readonly wireToVia: number
  private readonly visited: Uint32Array
  private generation = 0
  private readonly wireOffsets: Int32Array
  private readonly viaOffsets: Int32Array
  private readonly drillOffsets: Int32Array

  readonly layers: string[]
  readonly columns: number
  readonly origin: Point
  readonly step: number
  readonly width: number
  readonly diameter: number

  constructor({
    layers,
    columns,
    rows,
    origin,
    step,
    width,
    diameter,
    gap,
  }: {
    layers: string[]
    columns: number
    rows: number
    origin: Point
    step: number
    width: number
    diameter: number
    gap: number
  }) {
    this.layers = layers
    this.columns = columns
    this.origin = origin
    this.step = step
    this.width = width
    this.diameter = diameter
    this.area = columns * rows
    this.drills = this.area * layers.length
    this.size = this.drills + this.area
    this.fixed = new Int32Array(this.size)
    this.occupancy = new Int32Array(this.size)
    this.history = new Float32Array(this.size)
    this.visited = new Uint32Array(this.size)
    this.pitch = (diameter + gap) / step
    this.wireToVia = ((width + diameter) / 2 + gap) / step
    this.wireOffsets = this.offsets((width + gap) / step)
    this.viaOffsets = this.offsets(this.wireToVia)
    this.drillOffsets = this.offsets(this.pitch)
  }

  cell(point: Point): number {
    return (
      Math.round((point.x - this.origin.x) / this.step) +
      this.columns * Math.round((point.y - this.origin.y) / this.step)
    )
  }

  point(cell: number): Point {
    return {
      x: this.origin.x + (cell % this.columns) * this.step,
      y:
        this.origin.y +
        Math.floor((cell % this.area) / this.columns) * this.step,
    }
  }

  private offsets(radius: number): Int32Array {
    const result: number[] = []
    const limit = Math.ceil(radius)
    for (let dy = -limit; dy <= limit; dy++) {
      for (let dx = -limit; dx <= limit; dx++) {
        if (Math.hypot(dx, dy) < radius - 1e-8)
          result.push(dy * this.columns + dx)
      }
    }
    return Int32Array.from(result)
  }

  private stamp(indices: number[], center: number, offsets: Int32Array): void {
    for (const delta of offsets) {
      const key = center + delta
      if (this.visited[key] === this.generation) continue
      this.visited[key] = this.generation
      indices.push(key)
    }
  }

  path(cells: number[]): ChannelPath {
    const indices: number[] = []
    this.generation++
    let previous = -1
    for (const cell of cells) {
      const xy = cell % this.area
      this.stamp(indices, cell, this.wireOffsets)
      this.stamp(indices, this.drills + xy, this.viaOffsets)
      if (previous >= 0 && Math.abs(cell - previous) >= this.area) {
        for (let offset = 0; offset < this.drills; offset += this.area) {
          this.stamp(indices, offset + xy, this.viaOffsets)
        }
        this.stamp(indices, this.drills + xy, this.drillOffsets)
      }
      previous = cell
    }
    return { cells, footprint: Int32Array.from(indices) }
  }

  mark(path: ChannelPath, delta: 1 | -1): void {
    for (const index of path.footprint) this.occupancy[index] += delta
  }

  /** Charge the history at the conflicting centerline, not its clearance halo. */
  conflicts(path: ChannelPath): number {
    let hits = 0
    let previous = -1
    for (const cell of path.cells) {
      if (this.occupancy[cell] > 0) {
        this.history[cell] += 2
        hits++
      }
      if (previous >= 0 && Math.abs(cell - previous) >= this.area) {
        const key = this.drills + (cell % this.area)
        if (this.occupancy[key] > 0) {
          this.history[key] += 2
          hits += Math.floor(this.pitch)
        }
      }
      previous = cell
    }
    return hits
  }
}

export function buildSurfaceChannelGrid({
  input,
  connections,
}: {
  input: SimpleRouteJson
  connections: Connection[]
}): SurfaceChannelGrid | null {
  const pads = connections.flatMap((c) => c.pointsToConnect)
  if (!pads.length || input.outline?.length) return null
  const [surface, ...inner] = getCopperLayerNames(input.layerCount)
  const opposite = inner.pop()
  if (!opposite) return null
  const layers = [surface, opposite, ...inner]
  if (pads[0].layer === opposite) layers.splice(0, 2, opposite, surface)
  if (pads.some((p) => p.layer !== layers[0])) return null
  const width = signalWidth(input, connections[0])
  const gap =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const diameter = input.minViaPadDiameter ?? 0.3
  if (
    width <= 0 ||
    diameter < width ||
    connections.some((c) => signalWidth(input, c) !== width)
  )
    return null
  const edge = (input.minBoardEdgeClearance ?? 0) + diameter / 2
  const padding = 5
  const x = Math.max(
    input.bounds.minX + edge,
    Math.floor(Math.min(...pads.map((p) => p.x)) - padding),
  )
  const y = Math.max(
    input.bounds.minY + edge,
    Math.floor(Math.min(...pads.map((p) => p.y)) - padding),
  )
  const spanX =
    Math.min(
      input.bounds.maxX - edge,
      Math.max(...pads.map((p) => p.x)) + padding,
    ) - x
  const spanY =
    Math.min(
      input.bounds.maxY - edge,
      Math.max(...pads.map((p) => p.y)) + padding,
    ) - y
  // Keep narrow pad channels at three samples per wire, to micron precision.
  const requested = Math.floor((width * 1000) / 3) / 1000
  const step = surfaceBridgeGridStep(
    spanX,
    spanY,
    requested,
    Math.floor(2_000_000 / (layers.length + 1)),
  )
  if (
    !Number.isFinite(step) ||
    step > width / 2 ||
    step < (diameter + gap) / 64
  )
    return null
  const columns = Math.ceil(spanX / step) + 1
  const rows = Math.ceil(spanY / step) + 1
  const margin = Math.ceil((diameter + gap) / step)
  const grid = new SurfaceChannelGrid({
    layers,
    columns,
    rows,
    origin: { x, y },
    step,
    width,
    diameter,
    gap,
  })
  const { fixed, area, drills } = grid
  for (let id = 0; id < grid.size; id++) {
    if (
      id % columns < margin ||
      id % columns >= columns - margin ||
      id % area < columns * margin ||
      id % area >= area - columns * margin
    )
      fixed[id] = -1
  }
  const owners = connections.map((connection) =>
    getConnectionCopperOwners({ input, connection }),
  )
  for (const item of fixedCopper(input)) {
    const index = owners.findIndex((names) =>
      item.owners.some((owner) => names.has(owner)),
    )
    const owner = index < 0 ? -1 : index + 1
    const offset = layers.indexOf(item.layer) * area
    const r = item.radius + diameter / 2 + gap
    const left = Math.max(
      0,
      Math.floor(
        ((item.rect?.minX ?? Math.min(item.a.x, item.b.x)) - r - x) / step,
      ),
    )
    const right = Math.min(
      columns - 1,
      Math.ceil(
        ((item.rect?.maxX ?? Math.max(item.a.x, item.b.x)) + r - x) / step,
      ),
    )
    const low = Math.max(
      0,
      Math.floor(
        ((item.rect?.minY ?? Math.min(item.a.y, item.b.y)) - r - y) / step,
      ),
    )
    const high = Math.min(
      rows - 1,
      Math.ceil(
        ((item.rect?.maxY ?? Math.max(item.a.y, item.b.y)) + r - y) / step,
      ),
    )
    // Cover the middle of a diagonal edge between adjacent samples.
    const wireRadius =
      Math.hypot(width / 2 + gap + item.radius, step / Math.SQRT2) - item.radius
    for (let row = low; row <= high; row++) {
      for (let col = left; col <= right; col++) {
        const id = row * columns + col
        const p = grid.point(id)
        if (copperTooClose(p, p, item, diameter / 2 + gap - 1e-8))
          fixed[id + drills] = -1
        if (offset < 0 || !copperTooClose(p, p, item, wireRadius - 1e-8))
          continue
        const prev = fixed[id + offset]
        fixed[id + offset] = prev && prev !== owner ? -1 : owner
      }
    }
  }
  for (const [index, c] of connections.entries()) {
    for (const pad of c.pointsToConnect) {
      if (pad.x < x || pad.y < y || pad.x > x + spanX || pad.y > y + spanY)
        return null
      const tag = fixed[grid.cell(pad)]
      if (tag !== 0 && tag !== index + 1) return null
    }
  }
  return grid
}
