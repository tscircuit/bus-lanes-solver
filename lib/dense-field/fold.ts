import { routeFan } from "./fan"
import { windReturns } from "./wind"
import type { BallField, Leg, ColumnEnds } from "./model"

export function* foldRows(
  g: ColumnEnds,
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const { frame } = context

  const { west, north, south } = frame
  const { first, edge, direct, fold, branches, other } = g
  const returns = edge.slice(first)
  const margin = 1.5
  const xTap = west - branches[0].length * 2 - 1
  // Keep the fold clear of the edge row even when the first or last
  // branch is absent. The pad coordinates are in quarter pitches.
  const edgeY = edge[0].pad[1]
  const top = Math.max(
    edgeY + context.pitch / context.unit,
    branches.at(-1)![0].pad[1],
  )
  const taps = branches.flatMap((bank) => {
    const depth = g.returnDepth[bank[0].i]
    const x = xTap - depth * 2 * margin
    const rise = (top - bank[0].pad[1]) / 2
    return bank.map((t) => ({ ...t, site: [x, t.pad[1] + rise] }))
  })
  const shelf = Math.min(taps[0].site[1], edgeY) + 1
  const high = taps.filter((t) => t.site[1] > shelf)
  const low = taps.filter((t) => t.site[1] < shelf)
  const width = returns.length + fold.length
  const start = west - 2 * Math.abs(west) - 1
  const upper = fold.map((t, i) => ({
    ...t,
    path: [[start - i * margin, shelf]],
  }))
  const through = returns.map((t, i) => ({
    ...t,
    site: [start + 2 + i * margin, shelf],
  }))
  const reserved = direct.concat(low.map((t) => ({ ...t, path: [] })))

  const head = yield* routeFan(
    {
      rs: [...upper, ...through, ...high],
      bounds: [
        start - (fold.length - 1) * margin - 1,
        shelf,
        3,
        other[0].site[1] + width + 1,
      ],
      options: {
        allowInterior: true,
        out: (x, y) => x > west && y < north && !(x === 0 && y >= north - 2),
        fixed: reserved,
        passes: 100,
        rotations: [1, 2, 3, 4],
        fromPads: [false, true],
        expansions: 4300000,
      },
    },
    context,
  )
  if (!Array.isArray(head)) return
  const southPads = fold.map((t) => ({ ...t, path: t.path.slice() }))
  const bottom = south - fold.length - 2
  southPads[0].path.at(-1)![1] += 2
  const outer = fold.length - 0.5
  for (const { across, step, lead, d } of foldOffsets(xTap, margin)) {
    const sites = edge.map((t) => ({
      ...t,
      site: [across, lead - step * t.j],
    }))
    const corners = southPads.map((t, i) => ({
      ...t,
      site: [west + i * d, bottom],
      gate: true,
    }))
    const pivot = sites[first].site
    const keep = {
      site: pivot,
      path: [
        pivot,
        [across + outer, pivot[1]],
        [across + outer, sites.at(-1)!.site[1] - 3],
      ],
    }
    const options = {
      allowInterior: true,
      out: (x: number, y: number) =>
        (y > 0 && x > west) ||
        (y > -2 && x >= west + 2) ||
        (x > west && y > south && x >= edge[0].pad[0] + 1),
      fixed: [...direct, ...head.slice(width), keep],
      passes: 64,
      expansions: 250000,
      fromPads: [true, false],
      rotations: [1, 3, 2, 4, 5, 6, 7],
    }
    const corner = yield* routeFan(
      {
        rs: [...corners, ...sites.slice(0, first), ...low],
        bounds: [west - 16, bottom, 0, shelf - 1],
        options: options,
      },
      context,
    )
    if (!Array.isArray(corner)) continue
    const tails = corner.slice(fold.length)
    const links = windReturns(
      {
        returns: sites.slice(first),
        corner: corner.slice(0, fold.length),
        upper: head,
        taps: tails,
      },
      context,
    )
    if (!links) continue
    return [...links, ...tails, ...direct, ...head.slice(width)]
  }
}

function* foldOffsets(
  xTap: number,
  margin: number,
): Generator<{ across: number; step: number; lead: number; d: number }> {
  for (const across of [xTap + 1, xTap + 2, xTap + 3, xTap])
    for (const step of [3.5, 4, 3])
      for (const lead of [1.5, 2, 3, 4])
        for (const d of [margin, 2]) yield { across, step, lead, d }
}
