import {
  aroundEnd,
  extendToX,
  extendToY,
  type TurnChannel,
} from "./column-channels"
import type { ColumnField } from "./interlocking-columns"
import type { Point } from "./types"

// At the foot of the field, the upper pair of tracks shares one opening
// and the lower pair uses the last one. The remaining wire ends on the
// drill between them.
export function returnColumns({
  field,
  near,
  back,
  outer,
  start,
}: {
  field: ColumnField
  near: Point[][]
  back: Point[][]
  outer: Point[][]
  start: number
}): boolean {
  const { through, opposite, pitch, space, clearance, south, north, prefix } =
    field
  const [upper, middle, last] = opposite.sites.slice(prefix)
  const [outerReturn, innerReturn, around] = back.slice(prefix)
  const [first, second, third] = through.sites.slice(2)
  const [inside, outside, center] = near.slice(2)
  const roll = space * Math.SQRT1_2
  const right = outer[0][2].x + clearance
  const edge = third.x + 2 * pitch
  const columns = 5
  const step = space + space / 4
  const left = start - 2 * pitch - space
  const west = Array.from({ length: columns }, (_, i) => left - step * i)
  const east = Array.from({ length: columns }, (_, i) => edge + step * i)
  const high = field.outside.sites.at(-4)!.y - space
  const highSlot = south - clearance
  const lowSlot = middle.y - clearance

  inside.pop()
  extendToY(inside, highSlot)
  const shoulder = upper.x - (clearance + space) / 2
  inside.push(
    { x: shoulder, y: highSlot },
    { x: shoulder - roll, y: highSlot - roll },
  )
  extendToX(inside, start)
  extendToY(inside, high)
  extendToX(inside, west[0])
  const across: TurnChannel[] = [
    { from: inside, to: [first, { x: east[0], y: first.y }] },
  ]

  const split = second.y + clearance
  for (const [i, arm] of [innerReturn, outerReturn].entries()) {
    arm.pop()
    extendToY(arm, split + (1 - i) * space)
    extendToX(arm, east[1 + i])
    const path: Point[] = []
    if (!i) {
      const x = middle.x + pitch / 2
      const y = upper.y + clearance
      const exit = shoulder + space / 2
      path.push(
        middle,
        { x, y: middle.y },
        { x, y },
        { x: exit, y },
        { x: exit - roll, y: y - roll },
      )
      extendToX(path, start - 2 * space)
      extendToY(path, high - step)
    } else path.push(upper, { x: upper.x - space, y: upper.y - space })
    extendToX(path, west[1 + i])
    across.push({ from: arm, to: path })
  }

  center.pop()
  extendToY(center, lowSlot)
  extendToX(center, west[3])
  across.push({ from: center, to: [third, { x: east[3], y: third.y }] })
  // Slide out of the half-pitch channel after clearing the bottom corner
  // of the pad. Allow room for the return of the outermost column.
  outside.pop()
  extendToY(outside, south + space)
  const elbow = outside.at(-1)!
  outside.push({ x: elbow.x - roll, y: elbow.y - roll })
  extendToY(outside, lowSlot - space)
  extendToX(outside, west[4])
  const loop = third.x - pitch / 2
  const bottom = third.y - clearance
  across.push({
    from: outside,
    to: [
      second,
      { x: loop, y: second.y },
      { x: loop, y: bottom },
      { x: east[4], y: bottom },
    ],
  })
  if (!aroundEnd(field, across)) return false
  around.pop()
  extendToY(around, north + clearance)
  extendToX(around, right)
  const below = through.sites.at(-1)!.y - 3 * pitch - clearance
  around.push({ x: right, y: below }, { x: last.x, y: below }, last)
  return true
}
