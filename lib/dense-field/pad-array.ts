import type { Obstacle, Point, SimpleRouteJson } from "../types"
import { stride } from "./cuts"

export type PadKey = string
type Pitch = number

export interface PadArray extends Point {
  pitch: number
  width: number
  height: number
  pads: Map<PadKey, Obstacle>
}

// Use the same resolution for row membership and coordinate lookups.
// Orthogonal rotations can leave tiny differences between aligned pads.
function coordinate(mm: number): number {
  return Math.round(mm * 1e6)
}

export function padKey(p: Point): PadKey {
  return `${coordinate(p.x)},${coordinate(p.y)}`
}

// A row and a column must agree on pitch. Index neighboring pads rather
// than comparing every pair of terminals or guessing pitch from trace width.
function neighbors(pads: Obstacle[]): Map<Pitch, Set<Obstacle>> {
  const pitches = new Map<Pitch, Set<Obstacle>>()
  for (const along of ["x", "y"] as const) {
    const across = along === "x" ? "y" : "x"
    pads.sort(
      (a, b) =>
        coordinate(a.center[across]) - coordinate(b.center[across]) ||
        a.center[along] - b.center[along],
    )
    for (let i = 1; i < pads.length; i++) {
      const a = pads[i - 1],
        b = pads[i]
      if (
        coordinate(a.center[across]) !== coordinate(b.center[across]) ||
        a.width !== b.width
      )
        continue
      const pitch = +(b.center[along] - a.center[along]).toFixed(6)
      if (pitch <= a.width) continue
      const group = pitches.get(pitch) ?? new Set<Obstacle>()
      group.add(a).add(b)
      pitches.set(pitch, group)
    }
  }
  return pitches
}

function takeArray({
  seed,
  remaining,
  pitch,
}: {
  seed: Obstacle
  remaining: Map<PadKey, Obstacle>
  pitch: number
}): PadArray | undefined {
  const queue: Obstacle[] = [seed]
  const pads = new Map<PadKey, Obstacle>()
  const { center } = queue[0]
  let x = center.x,
    y = center.y,
    right = x,
    top = y
  for (const pad of queue) {
    const p = pad.center
    const key = padKey(p)
    if (!remaining.delete(key)) continue
    pads.set(key, pad)
    x = Math.min(x, p.x)
    y = Math.min(y, p.y)
    right = Math.max(right, p.x)
    top = Math.max(top, p.y)
    for (const delta of [-pitch, pitch]) {
      const row = remaining.get(padKey({ x: p.x + delta, y: p.y }))
      const column = remaining.get(padKey({ x: p.x, y: p.y + delta }))
      if (row) queue.push(row)
      if (column) queue.push(column)
    }
  }
  const width = 1 + Math.round((right - x) / pitch)
  const height = 1 + Math.round((top - y) / pitch)
  if (
    Math.min(width, height) < 5 ||
    2 * Math.max(width, height) + 1 >= stride / 2
  )
    return
  if (pads.size < width * height * 0.8) return
  return { x, y, pitch, width, height, pads }
}

export function findPadArray(input: SimpleRouteJson): PadArray | undefined {
  const pads = input.obstacles.filter(
    (p) =>
      p.layers.length === 1 && p.layers[0] === "top" && p.width === p.height,
  )
  const terminals = new Set(
    input.connections.flatMap((c) => c.pointsToConnect.map(padKey)),
  )
  let best: PadArray | undefined
  let bestCount = 0
  for (const [pitch, group] of neighbors(pads)) {
    const remaining = new Map([...group].map((p) => [padKey(p.center), p]))
    for (const seed of remaining.values()) {
      const field = takeArray({ seed, remaining, pitch })
      if (!field) continue
      let count = 0
      for (const key of field.pads.keys()) if (terminals.has(key)) count++
      if (count <= bestCount) continue
      best = field
      bestCount = count
    }
  }
  return best
}
