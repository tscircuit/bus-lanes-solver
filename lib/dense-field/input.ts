import type {
  Setup,
  Point,
  Span,
  BallField,
  Cut,
  SimpleRouteJson,
  Pin,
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
// A bank can only occupy a corridor if every interior drill is in a
// corner gap of its own pad. Stop at the first incompatible placement.
function span(
  { i, a, d, pads }: { i: number; a: number; d: number; pads: number[] },
  context: BallField,
): Span | undefined {
  const inside: number[][] = []
  for (const [j, pad] of pads.entries()) {
    const site = a + j * d
    if (external(site, context)) continue
    if (!corners.includes(site - pad)) return
    inside.push([pad, site])
  }
  if (inside.length >= 2) return { i, a, d, inside }
}

// For known through rows, the first site determines the entire column.
// Free rows instead slide in each direction around an adjacent pad.
function* placements(through: Pin[], context: BallField): Generator<Span[]> {
  if (through.length) {
    const rows: Span[] = []
    for (const { i, site } of through) {
      const pads = context.banks[i].pins.map((p) => packPoint(p.to, context))
      const a = toP(context.width + site[0] / 2, 1 + site[1] / 2)
      const row = span({ i, a, d: -2 * stride, pads }, context)
      if (!row) return
      rows.push(row)
    }
    yield rows
    return
  }

  for (const [i, bank] of context.banks.entries()) {
    const pads = bank.pins.map((p) => packPoint(p.to, context))
    for (const { a, d } of rowStarts(pads)) {
      const row = span({ i, a, d, pads }, context)
      if (row) yield [row]
    }
  }
}

function* rowStarts(pads: number[]): Generator<Pick<Span, "a" | "d">> {
  const seen = new Set<string>()
  for (const [j, pad] of pads.entries()) {
    for (const d of [2, -2, 2 * stride, -2 * stride]) {
      for (const corner of corners) {
        const a = pad + corner - d * j
        const key = `${a}:${d}`
        if (seen.has(key)) continue
        seen.add(key)
        yield { a, d }
      }
    }
  }
}

// Each electrically bridged group needs a single exit. A folded bank
// must use the central contact to leave a channel on either side.
function centerContact(pads: number[], width: number): number {
  if (pads.length % 2) return pads[Math.floor(pads.length / 2)]
  return pads.toSorted(
    (a, b) => Math.abs(uv(a)[0] - width) - Math.abs(uv(b)[0] - width),
  )[0]
}

export function* viable(
  context: BallField,
  through: Pin[] = [],
): Generator<Cut, void> {
  const { banks, interior, bridges, width, height } = context
  for (const rows of placements(through, context)) {
    const reserved = new Set(
      rows.flatMap((row) => row.inside.map(([, site]) => site)),
    )
    if (reserved.size !== rows.reduce((n, row) => n + row.inside.length, 0))
      continue

    // A pad shared with a second bank still needs its surface escape.
    const covered = new Set(
      rows.flatMap((row) => row.inside.map(([pad]) => pad)),
    )
    for (const [i, bank] of banks.entries()) {
      if (rows.some((row) => row.i === i)) continue
      for (const pin of bank.pins) covered.delete(packPoint(pin.to, context))
    }
    const signals = new Set(interior.filter((p) => !covered.has(p)))
    const aliases = bridges.filter((b) => b.every((p) => signals.has(p)))
    for (const bridge of aliases) for (const p of bridge) signals.delete(p)
    const contacts = [...signals].map((p) => [p])
    for (const bridge of aliases) {
      if (through.length) contacts.push(bridge)
      else contacts.push([centerContact(bridge, width)])
    }
    const field = { width, height, contacts, reserved, bridges: aliases }
    const paths = escapes(field)
    if (paths) yield { rows, field, paths }
  }
}
