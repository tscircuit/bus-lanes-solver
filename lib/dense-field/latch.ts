import { toGrid, padPosition, leadEnd } from "./field"
import { trim } from "./trim"
import { partitionLeads } from "./tier"
import type { BallField, Pin, XY, Leg, BranchEnds, Shelf, Locks } from "./model"

export function lockBranches(
  { g, r, southTap }: { g: BranchEnds; r: Shelf; southTap: Pin[][] },
  context: BallField,
): Locks | undefined {
  const { banks, unit, input } = context
  const { south, west } = context.frame

  const via = (input.minViaPadDiameter! + input.defaultObstacleMargin!) / unit
  const gap =
    ((input.minViaPadDiameter! + input.minTraceWidth) / 2 +
      input.defaultObstacleMargin!) /
    unit

  const { outerRail, columnRail } = g
  const b = outerRail[0].i
  const tapColumn = Math.round(
    Math.max(...banks[b].pins.map((p) => toGrid(p.from, context)[0])),
  )
  const small = southTap.toSorted(
    (a, b) => b.length - a.length || a[0].i - b[0].i,
  )
  const d = via * small.length
  const top = south - (outerRail.length - 1) * 2 - 1 - via - gap

  const outer = small[0].length
  const base = top - d * outer
  const reaches = r.gates.filter(
    (t) => t.i !== b || (t.j > outer && t.j < outer * 2 - via),
  )
  const lead = west - 3
  const bend = west - 45
  const channel = west - 76
  const shapes = []
  let prev, fold
  for (const [i, t] of r.gates.entries()) {
    const y = south - 5 - i
    const edge = south - 14 - i * 1.25
    const z = channel + 1 + i * 0.5
    const transition = i < r.k ? bend + i * 0.5 : lead - 23.5 - (i - r.k) * 0.5
    const [, h] = t.site
    let path = t.path.slice()
    if (i === 0)
      path = path.slice(0, 2).concat([
        [west - 8, south],
        [west - 24, south],
        [west - 29, y],
      ])
    path.push(
      [transition + Math.abs(h - (y - 6)), h],
      [transition, y - 6],
      [z + y - 6 - edge, y - 6],
      [z, edge],
    )
    const site = [tapColumn, top - d * t.j]
    const turn = tapColumn + i + 2 + (i >= 4 ? 2 : 0)
    if (i === 0)
      path.push([tapColumn - d, edge], [tapColumn - d, site[1]], site)
    else if (reaches.includes(t)) {
      const m = reaches.indexOf(t)
      if (prev === undefined) return
      const above = top - d * prev - d + 1.5
      const col = tapColumn - d + 1 + m
      const lower = base + gap + m
      const u = tapColumn + 2 + m + (m >= reaches.length - 2 ? 3 : 0)
      path.push([turn, edge], [turn, above])
      let floor = above
      if (prev < small[small.length - 1].length) {
        floor -= 0.5
        path.push([tapColumn - 0.75, above], [tapColumn - 1.25, floor])
      }
      path.push([col, floor], [col, lower], [u, lower])
      if (t.i !== b) {
        const depth = top - d * (outer + 1) - 3
        path.push(
          [u, depth],
          [tapColumn - 4, depth],
          [tapColumn - 4, top - d * (outerRail.length - 1) + 4],
        )
        const shared = columnRail.find(
          (a) => padPosition(a, context) === padPosition(t, context),
        )
        if (!shared) return
        fold = { ...t, path, site: shared.site }
        continue
      }
      path.push([u, site[1]], site)
    } else {
      prev = t.j
      path.push([turn, edge], [turn, site[1]], site)
      for (const [n, tap] of small.entries()) {
        const q = tap.find(
          (q) => padPosition(q, context) === padPosition(t, context),
        )
        if (!q) continue
        // Stagger the short tap between the two longer taps. It can
        // terminate beside the common pad instead of widening every row.
        const branch = path.slice(0, -1)
        let site2 = [tapColumn + via, site[1] - n * via]
        if (n > 0) branch.push([tapColumn + via, site[1]])
        if (n === small.length - 1) {
          const turnY = site[1] - gap
          branch.push([tapColumn + via, turnY])
          site2 = [tapColumn - via, turnY - 2 * via]
        }
        branch.push(site2)
        shapes.push({ ...q, site: site2, path: trim(branch, context) })
      }
    }
    shapes.push({ ...t, site, path: trim(path, context) })
  }
  const outside = tapColumn - d - 2
  const tail = top - d * r.tail.j
  shapes.push({
    ...r.tail,
    site: [tapColumn, tail],
    path: [
      ...outerArc({ p: r.tail, delta: 0, bend, tapColumn, outside }),
      [outside, tail],
      [tapColumn, tail],
    ],
  })
  const { left } = partitionLeads(g, context)
  const head = left.find((t) => leadEnd(t)[1] < leadEnd(r.tail)[1])
  if (!head || !fold) return
  const direct = left.filter((t) => t !== head)
  const wrap = [head, fold].map((t, i) => {
    const path = i
      ? t.path.slice()
      : [
          ...outerArc({ p: t, delta: 1, bend, tapColumn, outside }),
          [outside + 1, tail + 2],
        ]
    const reach = tapColumn + 2 + i * 2
    const low = tail - 2 - i * 2
    const u = outside - 1 - i
    const h = south + 1 + i * 2
    path.push(
      [reach, tail + 2 + i * 2],
      [reach, low],
      [u, low],
      [u, h],
      [bend + 6, h],
    )
    return { ...t, path }
  })
  return { shapes, wrap, direct }
}

function outerArc({
  p,
  delta,
  bend,
  tapColumn,
  outside,
}: {
  p: Leg
  delta: number
  bend: number
  tapColumn: number
  outside: number
}): XY[] {
  const [x, y] = leadEnd(p),
    z = y - 8
  return [
    ...p.path,
    [x - 8, z],
    [x - 24, z],
    [x - 30, z - 6],
    [bend - 1, z - 6],
    [bend - 7, z - 12],
    [tapColumn + 13, z - 12],
    [tapColumn + 10, z - 15],
    [outside + delta, z - 15],
  ]
}
