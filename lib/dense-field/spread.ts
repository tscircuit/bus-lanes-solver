import {
  fromDenseRow,
  rotatePad,
  fromDensePad,
  fromPad,
  rotateRow,
} from "./project"
import { type ConnectorRows, connectorPads } from "./crossbar"
import { toGrid, toBoard } from "./field"
import { bevel } from "./bevel"
import type { BallField } from "./model"

export function* spreadCrossing(
  bundle: ConnectorRows,
  context: BallField,
): Generator<void, boolean | undefined> {
  const { input } = context

  const { farTap, outerRail } = bundle.rails
  const lanes = connectorPads(farTap).length
  const mid = outerRail.origin[0]
  const th = toGrid(outerRail.sites[0], context)[1]
  const rails = input.obstacles
    .filter((o) => {
      const [x, y] = toGrid(o.center, context)
      return (
        o.width * 4 < o.height &&
        x > mid - 30 &&
        x < mid + 20 &&
        y < th &&
        y > th - 55
      )
    })
    .map((o) => toGrid(o.center, context))
  const xs = [...new Set(rails.map(([x]) => x))].sort((a, b) => a - b)
  const ys = rails.map((p) => p[1])
  const y1 = Math.floor(Math.min(...ys)),
    y2 = Math.ceil(Math.max(...ys))
  const low = y1 - 14,
    high = y2 + 78
  const v = xs.length - lanes - 1
  const narrow = bundle.placed
    .find((p) => p.request === outerRail.bank.input)!
    .plan.escapes.filter((_, i) => i % 2 === 0)
    .flatMap((e) =>
      e.route
        .filter((p) => p.route_type === "wire")
        .map((p, i) => ({ e, i, p: toGrid(p, context) })),
    )
    .filter(({ p: [x, y] }) => y < high && y > y2 && x < mid + 10)
    .sort((a, b) => b.p[0] - a.p[0])
  if (!narrow.length || v < 0) return
  const turn = narrow[0]
  const [x, y] = turn.p
  // Allow one diagonal track at the mouth of the slot.
  const offset = lanes + Math.SQRT2
  const level = high + 38
  const s = turn.e.route
  const wire = s[turn.i]
  const jog = [
    [x, level + offset],
    [x - offset, level],
    [x - offset, y - offset],
  ]
  s.splice(turn.i, 1, ...jog.map((z) => ({ ...wire, ...toBoard(z, context) })))
  const slot = connectorPads(farTap).map((_, j) => {
    const x = (xs[v + j] + xs[v + j + 1]) / 2
    const y = y2 + 6 + j * 1.6
    const u = turn.p[0] - lanes + j
    const shift = Math.abs(half(x) - x)
    const step = y1 - 6
    return bevel(
      [
        [half(x), low],
        [half(x), step - shift],
        [x, step],
        [x, y],
        [u, y + u - x],
        [u, high],
      ],
      context,
    ).map((p) => toBoard(p, context))
  })

  const options = {
    limit: 14500000,
    passes: 170,
    modes: [fromDenseRow, rotatePad, fromDensePad, fromPad, rotateRow],
  }
  const first = yield* bundle.route({
    from: connectorPads(farTap),
    sites: slot.map((t) => t[0]),
    options: { ...options, wall: (_, y) => y > low, margin: 19 },
  })
  if (!first) return
  const last = yield* bundle.route({
    from: slot.map((t) => ({ ...t.at(-1)!, layer: "top" })),
    sites: bundle.sites(farTap),
    options: { ...options, wall: (_, y) => y < high, margin: 14 },
  })
  if (!last) return
  return bundle.add(
    farTap,
    slot.map((t, i) => [...first[i].slice(0, -1), ...t, ...last[i].slice(1)]),
  )
}

function half(x: number): number {
  return Math.round(x * 2) / 2
}
