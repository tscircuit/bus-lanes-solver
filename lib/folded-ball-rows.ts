import type { BankContext } from "./find-via-rows"
import { ballLattice } from "./shared-landing-candidates"
import { siteSearch, routeSites } from "./route-site-row"
import type { Point, Terminal } from "./types"
import { bankViaClearance } from "./project-bus-bank"
import { row, type CornerRow } from "./corner-rows"

export interface BallFold {
  main: BankContext
  neighbor: BankContext
  pitch: number
  columns: number
  prefix: number
  tail: number
  origin: Point
  floor: number
}

function atBall(
  point: Point,
  {
    origin,
    pitch,
    column,
    row,
  }: { origin: Point; pitch: number; column: number; row: number },
): boolean {
  return (
    Math.abs(origin.x + column * pitch - point.x) < 1e-6 &&
    Math.abs(origin.y + row * pitch - point.y) < 1e-6
  )
}

// Look for a continuous row with a partial row on either side. A second
// bus fills the unused columns in reverse order and wraps back above it.
export function ballFold(
  main: BankContext,
  neighbor: BankContext,
): BallFold | undefined {
  const pins = main.pins.map((p) => p.to)
  const grid = ballLattice(pins)
  if (!grid || grid.pitch < main.pitch || main.width !== neighbor.width) return
  const { pitch } = grid
  const prefix = pins.findIndex((p) => p.y !== pins[0].y)
  if (prefix < 1) return
  const columns = pins.slice(prefix).findIndex((p) => p.y !== pins[prefix].y)
  const tail = pins.length - columns - prefix
  if (
    columns !== neighbor.pins.length ||
    tail < 3 ||
    tail > columns - 2 ||
    prefix > columns
  )
    return
  const origin = pins[prefix + columns]
  for (const [i, p] of pins.entries()) {
    const column = columns - prefix + i
    if (
      !atBall(p, {
        origin,
        pitch,
        column: column % columns,
        row: Math.floor(column / columns) - 2,
      })
    )
      return
  }
  for (const [i, { to }] of neighbor.pins.entries()) {
    const column = columns + tail - i - 1
    if (
      !atBall(to, {
        origin,
        pitch,
        column: column % columns,
        row: Math.floor(column / columns),
      })
    )
      return
  }
  let bottom = -2
  while (
    main.input.obstacles.some((o) =>
      atBall(o.center, { origin, pitch, column: 0, row: bottom - 1 }),
    )
  )
    bottom--
  return {
    main,
    neighbor,
    pitch,
    columns,
    prefix,
    tail,
    origin,
    floor: origin.y + (bottom - 0.5) * pitch,
  }
}

function* inside({
  bank,
  pads,
  sites,
  minX,
  maxX,
  minY,
  maxY,
  cut,
}: {
  bank: BankContext
  pads: Terminal[]
  sites: Point[]
  minX: number
  maxX: number
  minY: number
  maxY: number
  cut?: Point
}): Generator<void, Point[][] | undefined> {
  const state = siteSearch({
    input: bank.input,
    pads,
    margin: Math.ceil(Math.max(maxX - minX, maxY - minY)),
  })
  if (!state) return
  const { grid } = state.search
  for (let cell = 0; cell < grid.area; cell++) {
    const { x, y } = grid.point(cell)
    if (
      x < minX - 1e-6 ||
      x > maxX + 1e-6 ||
      y < minY - 1e-6 ||
      y > maxY + 1e-6
    )
      state.fixed[cell] = -1
    if (cut && x >= cut.x - 1e-6 && y > cut.y + 1e-6) state.fixed[cell] = -1
  }
  return yield* routeSites({
    state,
    sites,
    trial: { passes: 80, dense: true, heuristic: 1.32, conflicts: Infinity },
    expansions: 480000,
  })
}

// Separate the through row from the return channel. Temporary gates at
// the perimeter are wire waypoints. Only the through row is drilled here.
export function* splitField(
  fold: BallFold,
): Generator<
  void,
  { trunk: CornerRow; low: Point[][]; high: Point[][] } | undefined
> {
  const { main, neighbor, origin, pitch, columns, prefix, tail, floor } = fold
  const gap = main.width + bankViaClearance(main.input)
  const level = origin.y - pitch / 2
  const first = origin.x - (prefix + 0.5) * pitch
  const trunk = row(main, "y", level, first, pitch)
  const near = main.pins.slice(0, prefix + columns)
  const west = origin.x - 2 * pitch,
    east = origin.x + columns * pitch
  const low = yield* inside({
    bank: main,
    pads: near.map((p) => p.to),
    sites: trunk.sites.slice(0, near.length),
    minX: first - 1.5 * pitch,
    maxX: east - pitch + gap,
    minY: floor,
    maxY: origin.y + gap,
    cut: { x: west - gap, y: origin.y - gap },
  })
  if (!low) return
  const far = main.pins.slice(near.length).concat(neighbor.pins)
  const north = origin.y + 2.5 * pitch
  const gates: Point[] = []
  // Send the outside pair around the right edge. Push the two innermost
  // contacts through alternate gaps in the reverse row.
  for (let i = 0; i < tail - 1; i++)
    gates.push({ x: west, y: origin.y + ((i + 1) * pitch) / 2 })
  const left = gates.splice(-2, 1)[0]
  gates.push(
    { x: origin.x + (tail - 1.5) * pitch, y: north },
    { x: origin.x + (tail + 0.5) * pitch, y: north },
  )
  for (let i = tail - 1; i > 0; i--) {
    let column = i - 0.5
    if (i === tail - 1) column++
    gates.push({ x: origin.x + column * pitch, y: north })
  }
  gates.push(
    left,
    { x: east, y: origin.y },
    { x: east, y: origin.y + pitch / 2 },
  )
  for (let i = columns - 1; i > tail + 1; i--)
    gates.push({ x: origin.x + (i - 0.5) * pitch, y: north })
  const high = yield* inside({
    bank: main,
    pads: far.map((p) => p.to),
    sites: gates,
    minX: west,
    maxX: east,
    minY: origin.y,
    maxY: north,
  })
  if (!high) return
  return { trunk, low, high }
}
