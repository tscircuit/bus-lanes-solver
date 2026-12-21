import type { Point } from "./types"
import { simplify, distance } from "./geometry"
import type { BallFold } from "./folded-ball-rows"
import { splitField } from "./folded-ball-rows"
import { bankViaClearance } from "./project-bus-bank"
import { row, type RoutedRow } from "./corner-rows"

export function bevel(points: Point[], trim: number): Point[] {
  const path = simplify(points)
  const out = [path[0]]
  for (let i = 1; i < path.length - 1; i++) {
    const a = path[i - 1],
      b = path[i],
      c = path[i + 1]
    if (
      Math.abs((b.x - a.x) * (b.x - c.x) + (b.y - a.y) * (b.y - c.y)) > 1e-8
    ) {
      out.push(b)
      continue
    }
    const cut = Math.min(trim, distance(a, b) * 0.4, distance(c, b) * 0.4)
    for (const p of [a, c])
      out.push({
        x: b.x + (cut * (p.x - b.x)) / distance(p, b),
        y: b.y + (cut * (p.y - b.y)) / distance(p, b),
      })
  }
  out.push(path.at(-1)!)
  return out
}

export function* returnChannel(
  fold: BallFold,
): Generator<void, RoutedRow[] | undefined> {
  const split = yield* splitField(fold)
  if (!split) return
  const { main, neighbor, pitch, columns, origin, floor, tail } = fold
  const { trunk, high, low } = split
  const wrap = high.slice(0, tail),
    back = high.slice(tail)
  const clearance = bankViaClearance(main.input)
  const gap = main.width + clearance
  const step = gap * 1.06
  const radius =
    (main.input.minViaPadDiameter! + main.width) / 2 + clearance + gap * 0.1
  const level = origin.y + 2.5 * pitch + 3 * gap
  const edge = trunk.sites.at(-1)!.x
  const other = row(neighbor, "y", level, edge + 3 * gap, pitch + gap)
  const holes = other.sites
  const last = holes.at(-1)!
  // Separate the three through tracks at the point where each leaves
  // the ribbon. The other tracks stop at their assigned via in order.
  back[tail - 1].push({
    x: back[tail - 1].at(-1)!.x - 2 * gap,
    y: back[tail - 1].at(-1)!.y,
  })
  for (let i = 0; i < tail; i++) {
    const p = back[i],
      end = holes[i]
    if (i === 0) {
      p.push({ x: p.at(-1)!.x, y: level }, end)
      continue
    }
    let y = level + radius + i * step
    if (i === tail - 1) y += step
    p.push({ x: p.at(-1)!.x, y }, { x: end.x, y }, end)
  }
  const top = level + radius + (tail + 1) * step
  const splits = [tail - 1, 1, 0]
  for (const [i, index] of splits.entries()) {
    const p = wrap[tail - splits.length + i]
    const entry = holes[index].x - radius
    const exit = holes[tail - 1].x + other.bank.pitch / 2 + (i - 1) * gap
    const y = level - radius - i * step
    let start = level - radius
    if (index > 0) start = level + radius
    if (i === 0) start += index * step
    p.push(
      { x: p.at(-1)!.x, y: start },
      { x: entry, y: start },
      { x: entry, y },
      { x: exit, y },
      { x: exit, y: top + i * step },
    )
  }
  // The outside pins wind around the end of the second drill row.
  for (let i = tail; i < columns; i++) {
    const p = back[i],
      end = holes[i]
    const y = level - radius - (splits.length + columns - 1 - i) * step
    const corner = p.at(-1)!
    if (i === columns - 1) {
      const bend = origin.x + columns * pitch + gap * 3
      p.push(
        { x: bend, y: corner.y },
        { x: bend + corner.y - y, y },
        { x: end.x, y },
        end,
      )
      continue
    }
    const reach = radius + (columns - 2 - i) * step
    const x = last.x + reach
    const rise = level + reach
    const turn = corner.x + (columns - 2 - i) * 2 * gap
    p.push(
      { x: turn, y: corner.y },
      { x: turn, y },
      { x, y },
      { x, y: rise },
      { x: end.x, y: rise },
      end,
    )
  }
  for (const [i, p] of wrap.entries()) {
    const site = trunk.sites[low.length + i]
    const x = trunk.sites[0].x - 1.5 * pitch - i * gap * Math.SQRT2
    const y = floor - i * gap * Math.SQRT2
    let rise = site.x
    if (i === tail - 1) rise -= pitch / 2
    p.push(
      { x, y: p.at(-1)!.y },
      { x, y },
      { x: rise, y },
      { x: rise, y: site.y },
      site,
    )
  }
  return [
    {
      ...trunk,
      approaches: [...low, ...wrap.map((p) => bevel(p, gap * 0.75))],
    },
    { ...other, approaches: back.map((p) => bevel(p, gap * 0.75)) },
  ]
}
