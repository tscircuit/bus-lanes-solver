import type { ColumnField } from "./interlocking-columns"
import type { Point } from "./types"
import { bevel } from "./return-channel"
import { VectorScene } from "./vector-scene"

export interface TurnChannel {
  from: Point[]
  to: Point[]
}

// Find a clear strip across the entire group. The order at the two
// sides is reversed, so the outer conductor turns last at both edges.
export function aroundEnd(field: ColumnField, lanes: TurnChannel[]): boolean {
  const {
    through: { bank },
    space,
    outside,
  } = field
  const scene = new VectorScene(
    bank.input,
    { name: "", pointsToConnect: bank.pins[0].connection.pointsToConnect },
    bank.width,
    bank.copper,
  )
  const step = space + bank.width / 4
  const first = outside.sites.at(-1)!.y + field.clearance
  for (let y = first; y < bank.input.bounds.maxY; y += bank.width) {
    const joins = lanes.map(({ from, to }, i) => {
      const a = from.at(-1)!,
        b = to.at(-1)!
      const level = y + i * step
      return [a, { x: a.x, y: level }, { x: b.x, y: level }, b]
    })
    if (!joins.every((path) => scene.pathVisible(path))) continue
    for (const [i, { from, to }] of lanes.entries())
      from.push(...joins[i].slice(1, 3), ...to.toReversed())
    return true
  }
  return false
}

export function trimChannel(path: Point[], gap: number): Point[] {
  return bevel(path, gap * 0.75)
}

export function extendToX(path: Point[], x: number): void {
  path.push({ x, y: path.at(-1)!.y })
}
export function extendToY(path: Point[], y: number): void {
  path.push({ x: path.at(-1)!.x, y })
}

export function branchApproaches({ branch, pitch }: ColumnField): Point[][] {
  return branch.bank.pins.map(({ to }, i) => {
    const site = branch.sites[i]
    const y = to.y - pitch / 2
    return [to, { x: to.x + pitch / 2, y }, { x: site.x - pitch / 2, y }, site]
  })
}

// The outside pin column fans around the short branch. Return the inner
// pair through the gap between the first two drills. The outermost wire
// turns beyond the last drill so that it cannot cut across the others.
export function turnOutsideColumn(field: ColumnField): Point[][] {
  const { through, branch, prefix, depth, pitch, space, clearance } = field
  const start = prefix + depth
  const sites = through.sites.slice(start)
  const result: Point[][] = []
  const last = sites.at(-1)!
  const step = space + space / 3
  const first = branch.sites[0].x + clearance + space / 2
  const below = last.y - field.pitch / 2 - space / 2
  for (const [i, { to }] of through.bank.pins.slice(start).entries()) {
    const end = sites[i]
    const edge = first + (sites.length - 1 - i) * step
    const channel = to.y + pitch / 2
    const arm: Point[] = [
      to,
      { x: to.x + pitch / 2, y: channel },
      { x: edge, y: channel },
    ]
    if (!i) {
      const left = end.x - clearance - 2 * space
      arm.push(
        { x: edge, y: below },
        { x: left, y: below },
        { x: left, y: end.y },
      )
    } else if (i === 1) extendToY(arm, end.y)
    else {
      const split = sites[1].y + clearance + (i - 2) * space
      const turn = end.x - clearance - (i - 2) * space
      arm.push(
        { x: edge, y: split },
        { x: turn, y: split },
        { x: turn, y: end.y },
      )
    }
    result.push([...arm, end])
  }
  return result
}
