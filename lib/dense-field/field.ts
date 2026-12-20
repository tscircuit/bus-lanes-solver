import { packPoint, viable, unpackPoint } from "./input"
import { perimeterSites, routeInterior } from "./screen"
import type {
  BallField,
  BankContext,
  Point,
  XY,
  Pin,
  Leg,
  PackageRows,
  ColumnEnds,
} from "./model"

export function toGrid(p: Point, context: BallField): XY {
  const { origin, unit } = context
  return [
    +((p.x - origin.x) / unit).toFixed(5),
    +((p.y - origin.y) / unit).toFixed(5),
  ]
}

export function toBoard([x, y]: XY, context: BallField): Point {
  const { origin, unit } = context
  return {
    x: +(origin.x + x * unit).toFixed(8),
    y: +(origin.y + y * unit).toFixed(8),
  }
}

export function pinRow(
  {
    i,
    x = 0,
    y = 0,
    dx = 0,
    dy = 0,
  }: { i: number; x?: number; y?: number; dx?: number; dy?: number },
  context: BallField,
): Pin[] {
  const { banks } = context
  return banks[i].pins.map((pin, j) => ({
    i,
    j,
    pad: toGrid(pin.to, context),
    site: [x + dx * j, y + dy * j],
  }))
}

export function padPosition(t: Pin, context: BallField): number {
  const { banks } = context
  return packPoint(banks[t.i].pins[t.j].to, context)
}

export function leadEnd(t: Leg): XY {
  return t.path.at(-1)!
}

// Classify the whole connector in package coordinates. A tap coming
// from below turns back across the fold even if a side tap is absent.
function returnsBelow(bank: BankContext): boolean {
  let dx = 0
  let dy = 0
  for (const { from, to } of bank.pins) {
    dx += to.x - from.x
    dy += to.y - from.y
  }
  return dy > Math.abs(dx)
}

function returnDepths({
  branches,
  banks,
}: {
  branches: Pin[][]
  banks: BankContext[]
}): number[] {
  const returning = branches.filter(([pin]) => returnsBelow(banks[pin.i]))
  const depth = new Array<number>(banks.length).fill(0)
  for (const [index, [pin]] of returning.entries()) {
    depth[pin.i] = Math.min(index + 1, returning.length - index)
  }
  return depth
}

function bankDistance(bank: BallField["banks"][number]): number {
  const { from, to } = bank.pins[0]
  return (from.x - to.x) ** 2 + (from.y - to.y) ** 2
}

export function columnGroups(context: BallField): PackageRows | undefined {
  const { banks, height } = context

  const all = banks.map((_, i) => pinRow({ i }, context))
  const main = all[0]
  const y0 = main.findIndex((t) => t.pad[1] > main[0].pad[1])
  if (y0 <= 0) return
  const x = main[y0].pad[0]
  const runs = all
    .filter(
      (a) =>
        a.length >= height - 1 &&
        a[0].pad[0] < x &&
        a.at(-1)!.pad[0] > a[0].pad[0],
    )
    .sort((a, b) => b[0].pad[0] - a[0].pad[0])
  if (runs.length !== 3 || runs[0] !== main) return
  const [through, adjacent, edge] = runs
  const shared = all.filter((a) => a.length < height / 2)

  // On a shared pad column the lowest tap starts the fold. Place the
  // nearer connector first when two banks share the same terminals.
  const branches = shared.filter((q) => onColumn(edge[0].pad[0], q))
  branches.sort(
    (a, b) =>
      a[0].pad[1] - b[0].pad[1] ||
      bankDistance(banks[a[0].i]) - bankDistance(banks[b[0].i]),
  )
  const split = through.at(-1)!.pad[0]
  const arms = shared.filter((q) => onColumn(split, q))
  const outside = all
    .filter((a) => a.length >= height / 2 && a[0].pad[0] > split)
    .sort((a, b) => a[0].pad[0] - b[0].pad[0])
  if (outside.length !== 2 || arms.length !== 2 || branches.length < 2) return
  const [cross, straight] = outside
  const tap = shared.find((a) => onColumn(cross[0].pad[0], a))
  const assigned = new Set([...runs, ...outside, ...branches, ...arms])
  if (tap) assigned.add(tap)
  if (assigned.size !== all.length) return
  return {
    through,
    adjacent,
    edge,
    branches,
    arms,
    cross,
    straight,
    tap: tap ?? [],
  }
}

export function* columnExits(
  group: PackageRows,
  context: BallField,
): Generator<void, ColumnEnds | undefined> {
  const { height, frame } = context

  const { through, adjacent, edge, branches, arms, cross, straight, tap } =
    group
  const { west, north, east, south } = frame
  const inside = through.findIndex((t) => t.pad[1] === north - 4)
  const neighbor = adjacent.findIndex((t) => t.pad[1] === north - 4)
  if (inside < 0 || neighbor < 0) return
  const main = column({ bank: through, i: inside, side: -2 }, context),
    other = column({ bank: adjacent, i: neighbor, side: 2 }, context)
  const all = [...main, ...other]
  const tail = main.slice(inside + height)
  const direct = all.filter(
    (t) => Math.hypot(t.pad[0] - t.site[0], t.pad[1] - t.site[1]) < 3,
  )
  const fold = all
    .filter((t) => !tail.includes(t) && !direct.includes(t))
    .sort((s, t) => s.pad[0] - t.pad[0] || t.pad[1] - s.pad[1])
  // Reserve both through rows before assigning the remaining pad exits.
  const cuts = viable(context, [main[0], other[0]])
  const grid = cuts.next().value
  if (!grid) return
  const sites = perimeterSites(grid, context)
  const first = edge.findIndex((t) => t.pad[1] > edge[0].pad[1])
  if (first < 0) return
  const northWest = edge.slice(first, first + 2)
  const outer = edge.filter((t) => !northWest.includes(t) && t.pad[1] > 0)
  const order = [
    ...new Set(
      [...branches.flat(), ...outer].map((item) => padPosition(item, context)),
    ),
  ].sort((a, b) => a - b)
  const last = order.indexOf(padPosition(edge.at(-1)!, context))
  if (
    last > 0 &&
    toGrid(unpackPoint(order[last], context), context)[1] ===
      toGrid(unpackPoint(order[last - 1], context), context)[1]
  ) {
    const [outer] = order.splice(last, 1)
    order.splice(last - 1, 0, outer)
  }
  order.forEach((p, i) => sites.set(p, toBoard([west, 2 + 4 * i], context)))
  if (!tail.length || tail.some((t) => !sites.has(padPosition(t, context))))
    return
  const split = tail[0].pad[0]
  const down = tail.filter(
    (t) => toGrid(sites.get(padPosition(t, context))!, context)[1] === south,
  )
  const out = tail.filter(
    (t) => toGrid(sites.get(padPosition(t, context))!, context)[0] === east,
  )
  const up = tail.filter((t) => !down.includes(t) && !out.includes(t))
  for (const rs of [down, up.slice(1)])
    rs.forEach((t, i) =>
      sites.set(
        padPosition(t, context),
        toBoard(
          [
            split + 4 * i - 2,
            toGrid(sites.get(padPosition(t, context))!, context)[1],
          ],
          context,
        ),
      ),
    )

  for (const r of straight.slice(0, -1))
    sites.set(padPosition(r, context), toBoard([east, r.pad[1]], context))
  for (const r of cross.slice(0, -2)) {
    const lower = r.j < out.length
    const h = r.pad[1] + (lower ? -2 : 2)
    sites.set(
      padPosition(r, context),
      toBoard([east, h - (r.j === 0 ? 4 : 0)], context),
    )
  }
  out.forEach((t, i) =>
    sites.set(
      padPosition(t, context),
      toBoard([east, t.pad[1] - 2 - i * 4], context),
    ),
  )
  const gates = yield* routeInterior({ v: grid, sites }, context)
  if (!gates) return
  if (
    [...edge, ...branches.flat(), ...all, ...straight, ...cross].some(
      (t) => !gates.has(padPosition(t, context)),
    )
  )
    return
  const crossRow = pinRow(
    {
      i: cross[0].i,
      x: split + 5 * (cross.length - 1),
      y: tail.at(-1)!.site[1] - 2,
      dx: -5,
      dy: 0,
    },
    context,
  )
  const outerRow = pinRow(
    {
      i: straight[0].i,
      x: crossRow[0].site[0] - 2.5,
      y: crossRow[0].site[1] - 4,
      dx: -5,
      dy: 0,
    },
    context,
  )
  return {
    direct: direct.map((pin) => packageLead({ pin, gates }, context)),
    fold: fold.map((pin) => packageLead({ pin, gates }, context)),
    adjacent,
    edge: edge.map((pin) => packageLead({ pin, gates }, context)),
    returnDepth: returnDepths({ branches, banks: context.banks }),
    branches: branches.map((q) =>
      q.map((pin) => packageLead({ pin, gates }, context)),
    ),
    arms,
    tap,
    first,
    returnRow: tail.map((pin) => packageLead({ pin, gates }, context)),
    crossRow: crossRow.map((pin) => packageLead({ pin, gates }, context)),
    outerRow: outerRow.map((pin) => packageLead({ pin, gates }, context)),
    main,
    other,
    down,
  }
}
function column(
  {
    bank,
    i,
    side,
  }: {
    bank: Pin[]
    i: number
    side: number
  },
  context: BallField,
): Pin[] {
  const { north } = context.frame
  return pinRow(
    {
      i: bank[0].i,
      x: bank[i].pad[0] - 2,
      y: north + 4 * i - 4 + side,
      dx: 0,
      dy: -4,
    },
    context,
  )
}
function onColumn(x: number, pins: Pin[]): boolean {
  return pins.every((pin) => pin.pad[0] === x)
}
function packageLead(
  { pin, gates }: { pin: Pin; gates: Map<number, Point[]> },
  context: BallField,
): Leg {
  return {
    ...pin,
    path: gates.get(padPosition(pin, context))!.map((p) => toGrid(p, context)),
  }
}
