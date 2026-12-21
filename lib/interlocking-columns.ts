import { row, type CornerRow } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { bankViaClearance } from "./project-bus-bank"
import { routeSites, siteSearch } from "./route-site-row"
import { ballLattice } from "./shared-landing-candidates"
import type { Point } from "./types"

export interface ColumnField {
  through: CornerRow
  opposite: CornerRow
  outside: CornerRow
  branch: CornerRow
  prefix: number
  depth: number
  north: number
  south: number
  west: number
  pitch: number
  space: number
  clearance: number
}

// A bank wraps from one column through a full column and into the
// next. The two adjacent banks fill the unused ends in the same order.
function descends({
  bank,
  top,
  depth,
  first,
  pitch,
}: {
  bank: BankContext
  top: Point
  depth: number
  first: number
  pitch: number
}): boolean {
  return bank.pins.every(({ to }, i) => {
    const index = i + first
    return (
      Math.abs(to.x - top.x - Math.floor(index / depth) * pitch) < 1e-6 &&
      Math.abs(to.y - top.y + (index % depth) * pitch) < 1e-6
    )
  })
}

export function interlockingColumns(
  banks: BankContext[],
): ColumnField | undefined {
  if (banks.length !== 4) return
  const [main, edge, inner, tap] = banks
  const grid = ballLattice(main.pins.map((p) => p.to))
  if (!grid) return
  const { pitch } = grid
  const space = main.width + bankViaClearance(main.input)
  const clearance =
    main.input.minViaPadDiameter! / 2 +
    main.width / 2 +
    bankViaClearance(main.input)
  // Two tracks must fit between the drills. Three tracks must fit
  // through the external return row, which has a wider pitch.
  if (pitch < 2 * clearance + space - 1e-6) return
  const start = main.pins[0].to
  const prefix = main.pins.findIndex((p) => p.to.x !== start.x)
  if (prefix < 3) return
  const top = main.pins[prefix].to
  const depth = inner.pins.length
  const wrap = depth - prefix
  const tail = main.pins.length - prefix - depth
  const side = edge.pins.length - wrap
  if (
    wrap !== 3 ||
    tail !== 4 ||
    side !== depth - 1 ||
    tap.pins.length + tail !== depth - 1
  )
    return
  if (
    !descends({
      bank: main,
      top: { x: start.x, y: top.y },
      depth,
      first: wrap,
      pitch,
    })
  )
    return
  if (
    !descends({
      bank: inner,
      top: { x: start.x - pitch, y: top.y },
      depth,
      first: wrap,
      pitch,
    })
  )
    return
  if (
    !descends({
      bank: edge,
      top: { x: start.x - 2 * pitch, y: top.y },
      depth,
      first: 1,
      pitch,
    })
  )
    return
  const north = top.y + pitch / 2
  const south = north - depth * pitch
  const east = top.x + pitch / 2
  const first = south + pitch * 1.5
  if (
    !tap.pins.every(
      ({ to }, i) =>
        Math.abs(to.x - top.x - pitch) < 1e-6 &&
        Math.abs(to.y - first - i * pitch) < 1e-6,
    )
  )
    return
  const west = edge.pins[0].to.x - 2 * pitch
  return {
    prefix,
    depth,
    north,
    south,
    pitch,
    west,
    space,
    clearance,
    through: row(main, "x", east, north + prefix * pitch, -pitch),
    opposite: row(
      inner,
      "x",
      start.x - 1.5 * pitch,
      south + (prefix - 1) * pitch,
      -pitch,
    ),
    outside: row(
      edge,
      "x",
      west - pitch + main.width,
      edge.pins[0].to.y,
      2 * (clearance + space),
    ),
    branch: row(tap, "x", east + 3 * pitch, first, pitch),
  }
}

export function* splitColumnGates(
  field: ColumnField,
): Generator<void, Point[][] | undefined> {
  const {
    through,
    opposite,
    outside,
    prefix,
    north,
    south,
    pitch,
    west,
    space,
  } = field
  const near = through.bank.pins.slice(0, prefix)
  const pads = near
    .concat(outside.bank.pins, opposite.bank.pins)
    .map((p) => p.to)
  const state = siteSearch({
    input: through.bank.input,
    pads,
    margin: Math.ceil(north - south + space),
  })
  if (!state) return
  const { grid } = state.search
  const left = west - pitch,
    right = near[0].to.x + pitch / 2
  const high = north + pitch / 2,
    low = south - pitch / 2
  for (let c = 0; c < grid.area; c++) {
    const { x, y } = grid.point(c)
    if (
      x < left - 1e-6 ||
      x > right + space - 1e-6 ||
      y < low - 1e-6 ||
      y > high + 1e-6
    )
      state.fixed[c] = -1
  }
  const innerX = opposite.sites[0].x
  const sites: Point[] = [
    { x: innerX - pitch, y: high },
    { x: left, y: opposite.sites[0].y },
    { x: right - pitch, y: low },
    { x: right, y: low },
    { x: near.at(-1)!.to.x, y: low },
  ]
  const edge = outside.bank.pins
  const side = edge.length - 3
  for (let i = 0; i < side - 2; i++) {
    let y = edge[i].to.y - pitch / 2
    if (i === 0) y += pitch
    if (y <= opposite.sites[0].y + 1e-6) y -= pitch
    sites.push({ x: left, y })
  }
  sites.push(
    { x: innerX - pitch, y: low },
    { x: innerX - pitch / 2, y: low },
    { x: innerX + pitch / 2, y: high },
    { x: innerX, y: high },
    { x: left, y: north - 2 * pitch },
    ...opposite.sites.slice(0, prefix),
    { x: right - pitch / 2, y: high },
    { x: right - pitch, y: high },
    { x: right, y: high },
  )
  if (sites.length !== pads.length) return
  for (const rotate of [0, 1]) {
    const trial = {
      passes: 100,
      dense: true,
      rotate,
      heuristic: 1.25,
      conflicts: Infinity,
    }
    const z = yield* routeSites({ state, sites, trial, expansions: 420000 })
    if (z) return z
  }
}
