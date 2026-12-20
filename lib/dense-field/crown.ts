import { pinRow, toGrid, toBoard, padPosition } from "./field"
import { viable, unpackPoint } from "./input"
import { perimeterSites, routeInterior } from "./screen"
import type {
  BallField,
  Point,
  Pin,
  Subgroups,
  BranchEnds,
  Leg,
  XY,
} from "./model"

export function branchGroups(context: BallField): Subgroups | undefined {
  const { banks, width, height } = context

  const field = banks.map((_, i) => pinRow({ i }, context))
  const column = field.find(
    (q) => q.length > width && q[0].pad[0] > 0 && q[0].pad[1] < height * 2,
  )
  if (!column) return
  const top = field.find((q) => q.length >= width && q[0].pad[1] >= height * 2)
  const outer = field.find((q) => q.length > width && q[0].pad[1] === 0)
  if (!column || !top || !outer) return
  const upperTap = field
    .filter((q) => q[0].pad[1] > top[0].pad[1])
    .sort((a, b) => a[0].pad[1] - b[0].pad[1])
  const rows = field
    .filter((q) => q.length < width && q[0].pad[1] === column[0].pad[1])
    .sort((a, b) => b[0].pad[0] - a[0].pad[0])
  const southTap = field.filter((q) => q !== outer && q[0].pad[1] === 0)
  // The parallel layout has two opposed pairs and four taps along
  // the bottom edge. Reject ambiguous roles before laying out any copper.
  if (upperTap.length !== 2 || rows.length !== 2 || southTap.length !== 4)
    return
  const assigned = [column, outer, top, ...upperTap, ...rows, ...southTap]
  if (
    assigned.length !== field.length ||
    new Set(assigned).size !== assigned.length
  )
    return
  return { column, outer, top, upperTap, rows, southTap }
}

export function* branchExits(
  g: Subgroups,
  context: BallField,
): Generator<void, BranchEnds | undefined> {
  const { east, west, north, south } = context.frame

  const { column, top, outer, upperTap, rows } = g
  const depth = column.at(-1)!.pad[1] + 2
  for (const v of viable(1, context)) {
    const sites = perimeterSites(v, context)
    // Use the pad nearest the middle of the array for each bridge.
    // Off-centre exits trap branches on the outside of a folded bank.
    const centered = v.field.bridges.every((pads) => {
      const middle =
        pads.length % 2
          ? pads[Math.floor(pads.length / 2)]
          : pads.toSorted(
              (a, b) => centerDistance(a, context) - centerDistance(b, context),
            )[0]
      return sites.has(middle)
    })
    if (!centered) continue
    const contacts = v.field.signals.map((p) => {
      const [x, y] = toGrid(unpackPoint(p, context), context)
      return { p, x, y }
    })
    const lower = contacts.filter((t) => t.y < depth)
    const upper = contacts.filter((t) => t.y > depth)
    const levels = [...new Set(lower.map((p) => p.y))].sort((a, b) => a - b)
    if (levels.length !== 3) continue
    const [rim, shared, inner] = levels
    const insideRow = lower
      .filter((p) => p.y === inner)
      .sort((a, b) => a.x - b.x)
    const across = insideRow.find((p) => p.x > 0)
    if (!across) continue
    const right = lower.filter((t) => t.x > across.x && t.y >= shared)
    const eastCorner = lower
      .filter((t) => t.y === rim)
      .sort((a, b) => b.x - a.x)[0]
    right.unshift(eastCorner)
    const left = lower.filter((t) => t.x < -across.x && t.y === shared)
    const inside = insideRow.filter((p) => p.x < 0)
    // The first two pads straddle the outside lead on this edge.
    if (inside.length < 2) return
    left.push(inside[1], inside[0], ...inside.slice(2))
    const bottom = lower.filter(
      (t) => !left.includes(t) && !right.includes(t) && t !== across,
    )
    bottom.sort((a, b) => a.x - b.x || a.y - b.y)
    bottom.splice(1, 0, across)
    // The upper taps take the free outlets beyond the drill row.
    if (v.field.signals.some((p) => !sites.has(p))) continue
    const allPorts = v.field.signals.map((p) => sites.get(p)!)
    const eastPorts = sidePorts({ index: 0, value: east, allPorts }, context),
      westPorts = sidePorts({ index: 0, value: west, allPorts }, context)
    const northPorts = sidePorts({ index: 1, value: north, allPorts }, context),
      southPorts = sidePorts({ index: 1, value: south, allPorts }, context)
    while (eastPorts.length > westPorts.length + 1) {
      const extra = toGrid(eastPorts.pop()!, context)
      westPorts.push(toBoard([west, extra[1]], context))
    }
    const edge = upper
      .filter((t) => t.y === Math.min(...upper.map((p) => p.y)))
      .sort((a, b) => a.x - b.x)
    left.push(...edge.splice(0, westPorts.length - left.length))
    right.sort((a, b) => a.y - b.y || a.x - b.x)
    right.push(...edge.splice(edge.length - (eastPorts.length - right.length)))
    const topEdge = upper.filter((t) => !left.includes(t) && !right.includes(t))
    topEdge.sort((a, b) => a.x - b.x || b.y - a.y)
    const sides = [left, right, bottom, topEdge]
    const ports = [westPorts, eastPorts, southPorts, northPorts]
    if (sides.some((group, i) => group.length !== ports[i].length)) continue
    for (const [i, group] of sides.entries()) {
      for (const [j, t] of group.entries()) sites.set(t.p, ports[i][j])
    }
    const leads = yield* routeInterior({ v, sites }, context)
    if (!leads) continue
    const paths = new Map(
      [...leads].map(([p, a]) => [p, a.map((item) => toGrid(item, context))]),
    )
    for (const alias of v.field.bridges) {
      const owner = alias.find((p) => paths.has(p))
      if (owner === undefined) return
      for (const p of alias)
        if (p !== owner)
          paths.set(p, [
            toGrid(unpackPoint(p, context), context),
            ...paths.get(owner)!,
          ])
    }
    if ([...context.grid.keys()].some((p) => !paths.has(p))) continue
    const columnRail = assignPaths(
      {
        pins: pinRow(
          {
            i: column[0].i,
            x: column.at(-1)!.pad[0] - 2 - 4 * (column.length - 1),
            y: depth,
            dx: 4,
            dy: 0,
          },
          context,
        ),
        paths,
      },
      context,
    )
    return {
      paths,
      columnRail,
      outerRail: assignPaths({ pins: outer, paths }, context),
      upperRail: assignPaths({ pins: top, paths }, context),
      upper: upperTap.map((pins) => assignPaths({ pins, paths }, context)),
      pair: rows.map((pins) => assignPaths({ pins, paths }, context)),
    }
  }
}

function sidePorts(
  {
    index,
    value,
    allPorts,
  }: { index: number; value: number; allPorts: Point[] },
  context: BallField,
): Point[] {
  return allPorts
    .filter((q) => toGrid(q, context)[index] === value)
    .sort(
      (a, b) => toGrid(a, context)[1 - index] - toGrid(b, context)[1 - index],
    )
}

function centerDistance(p: number, context: BallField): number {
  return Math.abs(toGrid(unpackPoint(p, context), context)[0])
}

export function assignPaths(
  { pins, paths }: { pins: Pin[]; paths: Map<number, XY[]> },
  context: BallField,
): Leg[] {
  return pins.map((pin) => ({
    ...pin,
    path: paths.get(padPosition(pin, context))!,
  }))
}
