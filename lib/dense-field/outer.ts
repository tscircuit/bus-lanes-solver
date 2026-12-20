import { leadEnd, padPosition, toBoard } from "./field"
import { routeFan } from "./fan"
import type { BallField, Leg, ColumnEnds } from "./model"
import { fixedCopper, VectorScene } from "../vector-scene"
// Reserve room for through taps. Interpolate the other gates at a half
// track resolution, distributing the tightest gaps around the middle.
function distribute({
  indices,
  n,
  y,
}: {
  indices: number[]
  n: number
  y: number
}): number[] {
  const spacing = 8
  const pitch = 2
  if (!indices.length) return Array.from({ length: n }, (_, i) => y + i * pitch)
  const gates: number[] = Array(n).fill(NaN)
  for (const [i, end] of indices.entries()) {
    const level = y + i * spacing
    gates[end] = level
    if (!i) continue
    const start = indices[i - 1]
    const delta = Math.ceil((2 * spacing) / (end - start)) / 2
    for (let j = start + 1; j < end; j++) {
      const k = j - start,
        m = end - j
      let h = level - spacing + k * delta
      if (k === m) h = level - spacing / 2
      if (k > m) h = level - m * delta
      gates[j] = h
    }
  }
  for (let j = indices[0] - 1; j >= 0; j--) gates[j] = gates[j + 1] - 1.5
  for (let j = indices.at(-1)! + 1; j < n; j++) gates[j] = gates[j - 1] + pitch
  return gates
}

export function* outerRows(
  g: ColumnEnds,
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { frame } = context

  const { returnRow, crossRow, outerRow, down, tap } = g

  const bundle = [
    ...returnRow.slice(0, -down.length),
    ...crossRow.slice(0, -1),
    ...outerRow.slice(0, -1),
  ].sort((a, b) => rank(b) - rank(a))
  const knots = tap.map((q) =>
    bundle.findIndex(
      (t) => padPosition(q, context) === padPosition(t, context),
    ),
  )
  if (knots.some((i) => i < 0)) return
  const gap = 8
  const first = returnRow[0].site[1] - gap + 2
  const x = crossRow[0].site[0] + 4 * (outerRow.length - 0.5)
  const limit = frame.north + Math.abs(frame.east)
  for (const y of [first, first + 4]) {
    const slots = distribute({ indices: knots, n: bundle.length, y })
    const set = bundle.map((r, j) => ({
      ...r,
      site: [x, slots[j]],
      gate: true,
    }))
    const leads = yield* routeFan(
      {
        rs: set,
        bounds: [returnRow[0].site[0] + 2, slots[0] - 1, x, limit],
        options: {
          out: (x, h) => h < y && x < frame.east,
          passes: 70,
          expansions: 1850000,
        },
      },
      context,
    )
    if (Array.isArray(leads)) return leads
  }
}

function spaceGates(
  { rails, max, y, end }: { rails: Leg[]; max: number; y: number; end: number },
  context: BallField,
): number[] | undefined {
  const { banks, input } = context

  // Sweep past the keepouts toward the outer end of the inner row.
  const connection = banks[rails[0].i].pins[rails[0].j].connection
  const scene = new VectorScene(
    input,
    connection,
    input.minTraceWidth,
    fixedCopper(input),
  )
  const slots = []
  let x = max
  for (const i of rails.keys()) {
    const rest = rails.length - i
    let step = 1
    if (rest <= 3) step = 2.5
    if (i) x -= step
    while (
      x > end &&
      !scene.pathVisible([
        toBoard([x, y], context),
        toBoard([x, y - 12], context),
      ])
    )
      x -= 0.5
    if (x <= end) return
    slots.push(x)
  }
  return slots
}

export function* routeLedge(
  { g, leads }: { g: ColumnEnds; leads: Leg[] },
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { crossRow, outerRow, returnRow } = g
  const rails = leads.slice(
    0,
    leads.findLastIndex((t) => t.i === crossRow[0].i) + 1,
  )
  if (!rails.length) return
  const x = crossRow[0].site[0],
    end = outerRow.at(-1)!.site[0]
  const y = outerRow[0].site[1] - 4
  for (const offset of [3, 2.5, 4, 5]) {
    const sites = spaceGates(
      { rails, max: x + offset, y, end: end + 2 },
      context,
    )
    if (!sites) continue
    let count = 0
    const items = rails.map((r, i) => {
      const path = [[sites[i], y]]
      if (r.i !== returnRow[0].i) {
        const target = g.crossRow
          .concat(g.outerRow)
          .find((u) => u.i === r.i && u.j === r.j)!
        return { ...target, path }
      }
      const j = count++
      return {
        ...r,
        path,
        gate: true,
        site: [end + j, outerRow[0].site[1] + 7 - j * 1.5],
      }
    })
    const options = {
      allowInterior: true,
      out: (a: number, b: number) =>
        a < end || (a < end + 2.5 && b < outerRow[0].site[1] + 5),
      expansions: 700000,
      rotations: [1, 3],
      passes: 70,
      heuristic: 1.23,
      fromPads: [true, false],
    }
    const p = yield* routeFan(
      { rs: items, bounds: [end - 1.5, y, x + 14, y + 20], options },
      context,
    )
    if (Array.isArray(p)) return p
  }
}

function rank(t: Leg): number {
  return leadEnd(t)[0] - leadEnd(t)[1]
}
