import { padPosition, toBoard, pinRow } from "./field"
import { bevel } from "./bevel"
import { routeFan, surfaceVia } from "./fan"
import type { BallField, Trace, XY, Pin, Leg, ColumnEnds } from "./model"
import type { Wire } from "../types"
import { clear } from "./copper"
import { joinedSignalGeometryIsValid } from "../joined-signal-geometry"

function samePad({ a, b }: { a: Pin; b: Pin }, context: BallField): boolean {
  return padPosition(a, context) === padPosition(b, context)
}

function topWire(p: XY, context: BallField): Wire {
  const { input } = context
  return {
    ...toBoard(p, context),
    route_type: "wire" as const,
    layer: "top" as const,
    width: input.minTraceWidth,
  }
}

export function checkLeads(all: Leg[], context: BallField): boolean {
  const { banks, input } = context

  const traces = all.map(({ i, j, path, site }) => {
    const connection = banks[i].pins[j].connection
    const route: Trace["route"] = bevel(path, context).map((item) =>
      topWire(item, context),
    )
    route.push(surfaceVia(site, context))
    route.push({ ...topWire(site, context), layer: "bottom" })
    return {
      type: "pcb_trace" as const,
      pcb_trace_id: connection.name,
      connection_name: connection.name,
      route,
    }
  })
  if (!traces.every((trace) => joinedSignalGeometryIsValid({ trace, input })))
    return false
  return clear(input, traces)
}

function attachTaps(
  { taps, rails }: { taps: Pin[]; rails: Leg[] },
  context: BallField,
): Leg[] | undefined {
  const connected: Leg[] = []
  for (const tap of taps) {
    const rail = rails.find((r) => samePad({ a: r, b: tap }, context))
    if (!rail) return
    connected.push({ ...tap, path: rail.path })
  }
  return connected
}

export function* splitReturn(
  {
    g,
    west,
    cap,
    shelf,
  }: { g: ColumnEnds; west: Leg[]; cap: Leg[]; shelf: Leg[] },
  context: BallField,
): Generator<void, { upper: Leg[]; result: Leg[] } | undefined> {
  const { frame } = context

  const { returnRow, crossRow, outerRow, arms } = g
  const swing = shelf.filter((t) => t.gate)
  const start = cap
    .slice(shelf.length)
    .map((t) => returnRow.find((z) => samePad({ a: z, b: t }, context))!)
  const above = start.concat(
    returnRow.find((t) => swing.some((q) => samePad({ a: t, b: q }, context)))!,
  )
  if (above.some((t) => !t)) return
  const below = returnRow.slice(above.length)
  const [x, y] = returnRow.at(-1)!.site
  const divider = above.at(-1)!.site[1] + 1
  const held = west
    .filter((t) => g.fold.some((q) => samePad({ a: t, b: q }, context)))
    .map((t) => ({ ...t, site: null }))
  const gap = crossRow.at(-1)!.site[0] - x
  const xHigh = outerRow.at(-1)!.site[0]
  const [far, near] = arms
    .slice()
    .sort(
      (a, b) =>
        armOffset({ arm: b, returnRow }, context) -
        armOffset({ arm: a, returnRow }, context),
    )
  const turn = outerRow.at(-1)!.site[1] - 2
  const pitch = 4
  const end = frame.south
  for (const { drift, clearance, step } of returnOffsets()) {
    const first = above.map((t, j) => ({
      ...t,
      path: [[x - gap - 1.5 - step * ((j + 1) % above.length), divider]],
    }))
    const side = above.at(-1)!.site[1] - pitch * 1.5
    const nearRails = pinRow(
      { i: near[0].i, x: x + drift, y: side, dx: 0, dy: pitch * 2 },
      context,
    )
    const farRails = pinRow(
      {
        i: far[0].i,
        x: x - clearance,
        y: y - pitch - 0.5,
        dx: 0,
        dy: pitch * 2.5,
      },
      context,
    )
    const upperTaps = attachTaps(
      { taps: [farRails.at(-1)!, ...nearRails.slice(1)], rails: first },
      context,
    )
    if (!upperTaps) return
    const top = first.concat(upperTaps)
    const stop = first.at(-1)!.path[0][0]
    const upper = yield* routeFan(
      {
        rs: top,
        bounds: [x - 13, divider - pitch, x + 3, end + 2],
        options: {
          allowInterior: true,
          out: (a, b) =>
            (b < divider && a < stop + 0.5) ||
            (b > end && a !== x) ||
            (a > x + 2.5 && b > divider + pitch * 2),
          passes: 54,
          heuristic: 1.13,
          expansions: 180000,
          fixed: held,
          rotations: [1, 3],
          fromPads: [true, false],
        },
      },
      context,
    )
    if (!Array.isArray(upper)) continue
    for (const space of [1.5, 2, 1])
      for (const dz of [0, 1, 2]) {
        const sx = stop + space
        const bottom = below.map((t, j) =>
          j ? t : { ...t, path: [[sx, turn]] },
        )
        const farset = pinRow(
          {
            i: far[0].i,
            x: x - clearance,
            y: farRails[0].site[1] + dz,
            dx: 0,
            dy: pitch * 2.5 - dz / 2,
          },
          context,
        )
        const lowerTaps = attachTaps(
          { taps: [...farset.slice(0, -1), nearRails[0]], rails: bottom },
          context,
        )
        if (!lowerTaps) return
        const items = bottom.concat(
          lowerTaps,
          crossRow.at(-1)!,
          outerRow.at(-1)!,
        )
        const result = yield* routeFan(
          {
            rs: items,
            bounds: [sx, turn, xHigh + 5.5, end],
            options: {
              allowInterior: true,
              fixed: upper,
              out: (a: number, b: number) =>
                (b < turn + 8 && a > xHigh - 1 && b >= turn + 4) ||
                (b < turn + 1.5 && a > sx) ||
                (b < turn + 1 && a > x + 1),
              passes: 64,
              heuristic: 1.22,
              expansions: 230000,
              rotations: [1, 4, 5],
              fromPads: [false, true],
            },
          },
          context,
        )
        if (Array.isArray(result) && checkLeads(result.concat(upper), context))
          return { upper, result }
      }
  }
}

export function joinColumns(
  {
    g,
    west,
    r,
    shelf,
    turns,
  }: {
    g: ColumnEnds
    west: Leg[]
    r: Leg[]
    shelf: Leg[]
    turns: { upper: Leg[]; result: Leg[] }
  },
  context: BallField,
): Leg[] | undefined {
  const { upper, result } = turns

  const { outerRow, crossRow, tap: rows } = g
  const yMin = shelf[0].path[0][1]
  const [x0, y0] = outerRow.at(-1)!.site
  const mid = upper.concat(result)
  const extended = mid.filter(
    (t) => !r.some((q) => samePad({ a: t, b: q }, context)),
  )
  const missing = shelf.filter((t) => t.gate)
  const edge = missing.find((t) =>
    upper.some((q) => samePad({ a: q, b: t }, context)),
  )
  if (!result.length || !result[0].path.length) return
  const base = result[0].path[0]
  const tapOffset = 6
  for (const step of [1.1, 1.05, 1])
    for (const start of [yMin - r.length + 1, yMin - r.length + 2]) {
      const all = [...west, ...extended]
      for (const [i, t] of r.entries()) {
        const pos = shelf.find((z) => samePad({ a: z, b: t }, context))
        if (!i) {
          if (!pos) return
          all.push({
            ...t,
            site: pos.site,
            path: [...t.path.slice(0, -1), [pos.site[0], t.site[1]], pos.site],
          })
          continue
        }
        const dest = mid.filter((z) => samePad({ a: z, b: t }, context))
        const end = pos?.path[0] ?? dest[0]?.path[0]
        if (!end) return
        const path = traceAlongShelf({ t, index: i, end, start, step, yMin })
        for (const tap of rows.filter((q) =>
          samePad({ a: q, b: t }, context),
        )) {
          const site = [t.site[0] - tapOffset, t.site[1]]
          all.push({ ...tap, path: [...t.path.slice(0, -1), site], site })
        }
        if (!dest.length) {
          if (!pos) return
          all.push({ ...pos, path: [...path, ...pos.path.slice(1)] })
          continue
        }
        if (pos)
          path.push(
            ...pos.path.slice(1),
            ...shelfTurn({
              atEdge: pos === edge,
              destination: dest[0],
              x0,
              y0,
              crossRow,
              base,
            }),
          )
        for (const z of dest) all.push({ ...z, path: [...path, ...z.path] })
      }
      if (checkLeads(all, context)) return all
    }
}

function traceAlongShelf({
  t,
  index,
  end,
  start,
  step,
  yMin,
}: {
  t: Leg
  index: number
  end: XY
  start: number
  step: number
  yMin: number
}): XY[] {
  const [x, y] = t.site
  const [u] = end
  const ex = x - 1.5 + index,
    dep = start - index * step,
    m = yMin + 4 + index * 0.5
  const lead = t.path.slice()
  if (lead.at(-2)?.[1] === y) lead.pop()
  return [
    ...lead,
    [ex, y],
    [ex, m],
    [ex + 3, m - 3],
    [ex + 3, dep],
    [u, dep],
    end,
  ]
}

// Search the two sides of the returning row together. A near-side shift
// changes both the clearance available to the far row and its tap order.
function* returnOffsets(): Generator<{
  drift: number
  clearance: number
  step: number
}> {
  for (const drift of [0.5, 1, 0, 1.5])
    for (const clearance of [2.5, 2, 3, 3.5])
      for (const step of [1, 1.5]) yield { drift, clearance, step }
}
function shelfTurn({
  atEdge,
  destination,
  x0,
  y0,
  crossRow,
  base,
}: {
  atEdge: boolean
  destination: Leg
  x0: number
  y0: number
  crossRow: Leg[]
  base: XY
}): XY[] {
  if (atEdge)
    return [
      [x0 + 1, y0 + 3],
      [crossRow.at(-1)!.site[0] + 5, y0 + 1.5],
      [crossRow.at(-1)!.site[0] + 5, y0 - 3],
      [destination.path[0][0], y0 - 3],
    ]
  return [
    [x0, y0 + 2.5],
    [x0 + 1.5, y0 + 1],
    [x0 + 1.5, base[1]],
  ]
}

function armOffset(
  { arm, returnRow }: { arm: Pin[]; returnRow: Leg[] },
  context: BallField,
): number {
  return returnRow.findIndex((t) => samePad({ a: t, b: arm[0] }, context))
}
