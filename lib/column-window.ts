import { extendToX, extendToY } from "./column-channels"
import type { ColumnField } from "./interlocking-columns"
import type { Point } from "./types"
import { VectorScene } from "./vector-scene"

// Three wires have to pass through the same opening after the first
// column of pads. The first two drill gaps admit one of them each.
export function columnWindow({
  field,
  side,
  near,
}: {
  field: ColumnField
  side: Point[][]
  near: Point[][]
}): number | undefined {
  const { pitch, space, clearance, west, north, through, outside, south } =
    field
  const holes = outside.sites
  const low = holes[0]
  const top = holes.at(-1)!
  const end = holes.length - 3
  const step = space + space / 12
  let x = west - pitch
  const first = side[0]
  first.pop()
  extendToX(first, west - pitch / 2)
  extendToY(first, low.y)
  first.push(low)
  const tap = side.at(-1)!
  tap.pop()
  extendToX(tap, x - step)
  tap.push({ x: x - step, y: low.y + pitch / 2 + space / 2 })
  const entry = low.x + clearance + space / 8
  extendToX(tap, entry)
  extendToY(tap, north)
  extendToX(tap, entry + step)
  x -= step
  for (let i = 1; i < end; i++) {
    const arm = side[i]
    if (i === 2) x -= step // the unused opening is for the through bank
    x -= step
    arm.pop()
    if (i >= end - 2) extendToY(arm, south + space / 4 - (i - end + 2) * step)
    extendToX(arm, x)
    extendToY(arm, holes[i].y)
    arm.push(holes[i])
  }
  const mid = holes[end - 1].y + clearance
  const [inner, outer] = near
  const outsideX = low.x - clearance - step
  const far = through.sites[0]
  inner.pop()
  extendToY(inner, north + 2 * clearance)
  extendToX(inner, entry + 2 * step)
  extendToY(inner, mid + 2 * space)
  extendToX(inner, outsideX)
  extendToY(inner, top.y - pitch / 2)
  inner.push({ x: far.x, y: top.y - pitch / 2 }, far)

  extendToY(tap, mid + space)
  extendToX(tap, outsideX - step)
  extendToY(tap, top.y)
  tap.push(top)
  for (const [index, arm] of side.slice(end, end + 2).entries()) {
    arm.pop()
    extendToY(arm, through.sites[2].y - space + clearance * (1 - index))
    extendToX(arm, west + pitch + (pitch / 2) * (1 - index))
    extendToY(arm, holes[end + 1].y + clearance * (1 - index))
    if (!index) {
      extendToX(arm, low.x - clearance)
      extendToY(arm, holes[end].y)
    }
    arm.push(holes[end + index])
  }
  outer.pop()
  extendToX(outer, west - pitch - 3 * step)
  extendToY(outer, holes[1].y + pitch / 2 + space / 2)
  extendToX(outer, entry)
  extendToY(outer, mid)
  // Keep the bypass between the last rising lead and the surrounding
  // return channel. The clearance check includes adjacent components.
  const { bank } = through
  const scene = new VectorScene(
    bank.input,
    bank.pins[1].connection,
    bank.width,
    bank.copper,
  )
  const via = through.sites[1]
  for (
    let bend = outsideX - 2 * step;
    bend >= x - 2 * step;
    bend -= bank.width
  ) {
    const y = top.y + pitch + space
    const last = top.y - space / 2
    const offset = via.x + pitch + space / 2
    const bypass = [
      { x: bend, y: mid },
      { x: bend, y },
      { x: entry, y },
      { x: entry, y: last },
      { x: offset, y: last },
      { x: offset, y: via.y },
      via,
    ]
    if (!scene.pathVisible(bypass)) continue
    outer.push(...bypass)
    return x - step
  }
}
