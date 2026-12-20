import { distance } from "./geometry"
import type { LandingChoice } from "./shared-landing-candidates"
import type { Point } from "./types"
import { copperTooClose } from "./vector-scene"

// Count intersections of straight pad-to-via guides to rank layouts.
// Actual clearance is checked against the routed copper.
function side(a: Point, b: Point, c: Point): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
}

export function cost(a: LandingChoice, b: LandingChoice): number {
  if (a !== b) {
    const clearance = a.request.defaultObstacleMargin!
    for (const left of a.copper) {
      const radius = clearance + left.radius - 1e-7
      if (
        b.copper.some((right) => copperTooClose(left.a, left.b, right, radius))
      )
        return Infinity
    }
  }
  let score = 0
  for (const [i, { pad, site }] of a.links.entries()) {
    if (a === b) score += distance(pad, site)
    for (const [j, { pad: p, site: q }] of b.links.entries()) {
      if (a === b && j <= i) continue
      if (
        side(pad, site, p) * side(pad, site, q) < -1e-7 &&
        side(p, q, pad) * side(p, q, site) < -1e-7
      )
        score += 3
    }
  }
  return score
}

interface Layout {
  score: number
  choices: LandingChoice[]
}

export function* rankedLandings(
  pools: LandingChoice[][],
  alignOpen = false,
): Generator<void, Layout[][]> {
  const [free, a, b] = pools
  const costs = pools.map((list) => list.map((c) => cost(c, c)))
  // When two rows are open, keep the straight bank near its matching
  // columns. Lateral fan-out consumes channels needed by the wrapped row.
  if (alignOpen) {
    const laneCount = pools.reduce(
      (count, group) => count + group[0].links.length,
      0,
    )
    for (const [i, c] of free.entries()) {
      const start = c.links[0].site
      const end = c.links.at(-1)!.site
      const axis = start.y === end.y ? "x" : "y"
      for (const { site, pad } of c.links)
        costs[0][i] += Math.abs(pad[axis] - site[axis]) * laneCount
    }
  }
  const first = free.map((f) => a.map((c) => cost(c, f)))
  const second = free.map((f) => b.map((c) => cost(c, f)))
  const layouts: Layout[][] = []
  for (const [i, x] of a.entries()) {
    yield
    for (const [j, y] of b.entries()) {
      const fixed = costs[1][i] + costs[2][j] + cost(y, x)
      if (!Number.isFinite(fixed)) continue
      const options: Layout[] = []
      for (const [k, z] of free.entries()) {
        const score = fixed + costs[0][k] + first[k][i] + second[k][j]
        if (Number.isFinite(score)) options.push({ score, choices: [z, x, y] })
      }
      if (options.length)
        layouts.push(options.sort((a, b) => a.score - b.score).slice(0, 20))
    }
  }
  return layouts.sort((a, b) => a[0].score - b[0].score).slice(0, 96)
}

function edgeCost(choice: LandingChoice): number {
  const { links } = choice
  const first = links[0].site
  const last = links.at(-1)!.site
  const along =
    Math.abs(first.x - last.x) > Math.abs(first.y - last.y) ? "x" : "y"
  const across = along === "x" ? "y" : "x"
  const pads = links.map((l) => l.pad[across])
  const launch = choice.plan.traces[0].route[0][across]
  const edge =
    launch < Math.min(...pads) ? Math.min(...pads) : Math.max(...pads)
  const sign = Math.sign(launch - edge)
  const gap = (first[across] - edge) * sign
  if (
    gap < 0 ||
    Math.sign(last[along] - first[along]) !==
      Math.sign(links.at(-1)!.pad[along] - links[0].pad[along])
  )
    return Infinity
  const off =
    (first[along] + last[along]) / 2 -
    links.reduce((s, l) => s + l.pad[along], 0) / links.length
  return Math.abs(off) + gap
}

export function* adjacentLandings([a, b]: LandingChoice[][]): Generator<
  void,
  Layout[]
> {
  const scores = b.map(edgeCost)
  const layouts: Layout[] = []
  for (const x of a) {
    const score = edgeCost(x)
    if (!Number.isFinite(score)) continue
    yield
    for (const [i, y] of b.entries()) {
      if (Number.isFinite(scores[i]) && Number.isFinite(cost(x, y)))
        layouts.push({ choices: [x, y], score: score + scores[i] })
    }
  }
  return layouts.sort((x, y) => x.score - y.score).slice(0, 128)
}
