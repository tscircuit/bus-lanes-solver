import type {
  Setup,
  Point,
  Span,
  BallField,
  Cut,
  SimpleRouteJson,
} from "./model"

import { packageBank } from "../route-bus-bank"
import { toP, uv, escapes, corners, external, stride } from "./cuts"
type GridOrigin = Pick<BallField, "x" | "y" | "pitch">
export function packPoint(p: Point, { x, y, pitch }: GridOrigin): number {
  return toP(
    1 + Math.round(((p.x - x) / pitch) * 2),
    1 + Math.round(((p.y - y) / pitch) * 2),
  )
}
export function unpackPoint(p: number, { x, y, pitch }: GridOrigin): Point {
  const [u, v] = uv(p)
  return { x: x + ((u - 1) * pitch) / 2, y: y + ((v - 1) * pitch) / 2 }
}
// A bridge can use two adjacent pads only if each pad explicitly
// identifies both connections as its own copper.
function canBridge({
  left,
  right,
  grid,
  input,
}: {
  left: number
  right: number
  grid: BallField["grid"]
  input: SimpleRouteJson
}): boolean {
  const a = grid.get(left)
  const b = grid.get(right)
  if (!a || !b) return false
  return [a, b].every(({ to }) =>
    input.obstacles.some(
      (pad) =>
        Math.hypot(pad.center.x - to.x, pad.center.y - to.y) < 1e-6 &&
        pad.connectedTo.includes(a.connection.name) &&
        pad.connectedTo.includes(b.connection.name),
    ),
  )
}

export function ballGrid({ input, requests }: Setup): BallField | undefined {
  const banks = requests
    .map((r) => packageBank(r))
    .filter((b) => b !== undefined)
  if (
    banks.length !== requests.length ||
    banks.some((bank) => bank.pins.length < 2)
  )
    return
  const pins = banks.flatMap((b) => b.pins)
  // Only try the flow cut when most destinations occupy a single
  // regular package. A missing ball is not an available terminal.
  const neighborhood = 8 * input.minTraceWidth * 8
  const matched = pins
    .map((p) => p.to)
    .filter(
      (t) =>
        pins.filter(
          (p) =>
            Math.abs(p.to.x - t.x) < neighborhood &&
            Math.abs(p.to.y - t.y) < neighborhood,
        ).length >
        pins.length * 0.5,
    )
  if (!matched.length) return
  const steps = matched.flatMap((p) =>
    matched
      .map((q) => Math.hypot(p.x - q.x, p.y - q.y))
      .filter((x) => x > 1e-6),
  )
  const pitch = +Math.min(...steps).toFixed(6)
  if (
    !pitch ||
    !Number.isFinite(pitch) ||
    Math.abs(pitch - 8 * input.minTraceWidth) > 1e-6
  )
    return
  const pads = input.obstacles
    .filter(
      (p) =>
        p.layers.length === 1 &&
        p.width === p.height &&
        p.width < pitch * 0.8 &&
        matched.some(
          (m) =>
            Math.abs(m.x - p.center.x) < pitch * 1.01 &&
            Math.abs(m.y - p.center.y) < pitch * 1.01,
        ),
    )
    .map((p) => p.center)
  if (!pads.length) return
  const x = Math.min(...pads.map((p) => p.x)),
    y = Math.min(...pads.map((p) => p.y))
  const width = 1 + Math.round((Math.max(...pads.map((p) => p.x)) - x) / pitch)
  const height = 1 + Math.round((Math.max(...pads.map((p) => p.y)) - y) / pitch)
  if (
    width !== height ||
    width < 5 ||
    2 * width + 1 >= stride / 2 ||
    pads.length < width * height * 0.8
  )
    return
  const originGrid = { x, y, pitch }
  const grid = new Map<number, (typeof pins)[number]>()
  for (const p of pins)
    if (pads.some((q) => Math.hypot(q.x - p.to.x, q.y - p.to.y) < 1e-6))
      grid.set(packPoint(p.to, originGrid), p)
  const interior = [...grid.keys()].filter(
    (p) => !external(p, { width, height }),
  )
  const bridges: number[][] = []
  for (const p of interior) {
    const q = bridges.find((b) => b.at(-1)! === p - 2)
    if (
      grid.has(p - 2) &&
      interior.includes(p - 2) &&
      canBridge({ left: p - 2, right: p, grid, input })
    ) {
      if (q) q.push(p)
      else bridges.push([p - 2, p])
    }
  }
  const banksInField = banks.filter((b) =>
    b.pins.every(
      (p) =>
        grid.get(packPoint(p.to, originGrid))?.to.pcb_port_id ===
        p.to.pcb_port_id,
    ),
  )
  if (
    banksInField.length < 3 ||
    interior.length < (width - 2) * (height - 2) * 0.7
  )
    return

  return {
    input,
    requests,
    x,
    y,
    width,
    height,
    pitch,
    grid,
    interior,
    bridges,
    banks: banksInField,
    // Express tracks in quarter pitches around the middle of the first row.
    origin: unpackPoint(toP(width, 1), originGrid),
    unit: pitch / 4,
    frame: {
      west: -(width + 1) * 2,
      east: (width + 1) * 2,
      north: height * 4,
      south: -4,
    },
  }
}
function* aligned(originGrid: BallField): Generator<Span> {
  const { banks: banksInField, width, height } = originGrid
  for (const [i, b] of banksInField.entries()) {
    const covered = new Set<string>()
    const ps = b.pins.map((p) => packPoint(p.to, originGrid))
    for (const [j, p] of ps.entries())
      for (const d of [2, -2, 2 * stride, -2 * stride])
        for (const c of corners) {
          const a = p + c - d * j
          if (covered.has(a + " " + d)) continue
          covered.add(a + " " + d)
          const inside = ps.flatMap((p, k) =>
            !external(a + d * k, { width, height }) ? [[p, a + d * k]] : [],
          )
          if (
            inside.length < 2 ||
            inside.some(([p, v]) => !corners.includes(v - p))
          )
            continue
          yield { i, a, d, inside }
        }
  }
}
function* choices({
  rows,
  n,
  list,
}: {
  rows: Span[]
  n: number
  list: Span[]
}): Generator<Span[]> {
  if (!n) {
    yield rows
    return
  }
  for (const c of list) {
    if (rows.some((r) => r.i >= c.i)) continue
    yield* choices({ rows: [...rows, c], n: n - 1, list })
  }
}
export function* viable(n: number, context: BallField): Generator<Cut> {
  const { banks: banksInField, interior, bridges, width, height } = context
  const list = [...aligned(context)]
  for (const rows of choices({ rows: [], n, list })) {
    const taken = new Set(rows.flatMap((c) => c.inside.map(([_, v]) => v)))
    if (taken.size !== rows.reduce((s, c) => s + c.inside.length, 0)) continue
    const holes = new Set(rows.flatMap((c) => c.inside.map(([p]) => p)))
    const signals = interior.filter(
      (p) =>
        !holes.has(p) ||
        banksInField.some(
          (b, i) =>
            !rows.some((r) => r.i === i) &&
            b.pins.some((s) => packPoint(s.to, context) === p),
        ),
    )
    const aliases = bridges.filter((b) => b.every((p) => signals.includes(p)))
    let sets = [signals.filter((p) => !aliases.some((a) => a.includes(p)))]
    for (const b of aliases)
      sets = sets.flatMap((set) => b.map((p) => [...set, p]))
    for (const remaining of sets) {
      const field = {
        width,
        height,
        signals: remaining,
        reserved: taken,
        bridges: aliases,
      }
      const paths = escapes(field)
      if (paths) yield { rows, field, paths }
    }
  }
}
