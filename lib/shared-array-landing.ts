import { distance } from "./geometry"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import {
  ballLattice,
  landingChoices,
  type Lattice,
  type LandingChoice,
} from "./shared-landing-candidates"
import { cost } from "./shared-landing-layouts"
import type { Point, SimpleRouteJson, Trace } from "./types"

function hasStraightRow(request: SimpleRouteJson): boolean {
  const pads = request.connections.map((c) => c.pointsToConnect[1])
  return (
    pads.every((p) => Math.abs(p.x - pads[0].x) < 1e-6) ||
    pads.every((p) => Math.abs(p.y - pads[0].y) < 1e-6)
  )
}

interface ArrayFrame {
  lattice: Lattice
  axis: "x" | "y"
  side: number
  edge: number
  source: Point
}

// Straight rows use the nearest interstitial sites. For equal distances,
// leave the gaps facing the incoming wide bank open for its surface fan.
function nearestRow(
  choices: LandingChoice[],
  frame: ArrayFrame,
): LandingChoice | undefined {
  const { lattice, source } = frame
  let best: LandingChoice | undefined
  let away = -Infinity
  let shortest = Infinity
  for (const choice of choices) {
    const score = cost(choice, choice)
    if (score > shortest + 1e-6) continue
    const { pad, site } = choice.links[0]
    const shift =
      (site.x - pad.x) * (lattice.x - source.x) +
      (site.y - pad.y) * (lattice.y - source.y)
    if (score >= shortest - 1e-6 && shift <= away) continue
    best = choice
    shortest = score
    away = shift
  }
  return best
}

function* placeNeighbor({
  request,
  plan,
  frame,
}: {
  request: SimpleRouteJson
  plan: RepairedBusDogbones
  frame: ArrayFrame
}): Generator<void, LandingChoice | undefined> {
  const { axis, side, edge, lattice } = frame
  // A bank wrapping onto a second row enters from the opposite side.
  // Keep one pitch free outside the array for the outer balls to escape.
  const wrap = !hasStraightRow(request)
  const direction = axis === "x" ? { x: 0, y: side } : { x: -side, y: 0 }
  const choices = yield* landingChoices({
    request,
    input: { ...request, traces: [...plan.escapes, ...plan.traces] },
    lattice,
    aligned: true,
    direction: wrap ? direction : undefined,
  })
  if (!wrap) return nearestRow(choices, frame)
  const outside = choices.filter(
    ({ links }) => side * (edge - links[0].site[axis]) >= lattice.pitch - 1e-6,
  )
  return outside.sort((a, b) => cost(a, a) - cost(b, b))[0]
}

// Each bank keeps its own terminals, parallel carrier and two rows of drills.
export function* addArrayNeighbors({
  input,
  plan,
  neighbors,
  balls,
  landingPads,
}: {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  neighbors: SimpleRouteJson[]
  balls: Point[]
  landingPads: Map<Trace, Point>
}): Generator<void, SimpleRouteJson | undefined> {
  if (!neighbors.length) return input
  const lattice = ballLattice(balls)
  if (!lattice) return
  const first = plan.traces[0].route.at(-1)!
  const last = plan.traces.at(-1)!.route.at(-1)!
  const axis = Math.abs(first.x - last.x) < 1e-6 ? "x" : "y"
  const side = Math.sign(first[axis] - lattice[axis])
  const offsets = balls.map((p) => side * p[axis])
  const gap = side * first[axis] - Math.max(...offsets)
  // The surface fan needs a track pitch per gap in the wide bank.
  const pitch = input.minTraceWidth + input.defaultObstacleMargin!
  if (gap + 1e-6 < (plan.traces.length - 1) * pitch) return
  const edge = side * Math.min(...offsets)
  const frame: ArrayFrame = {
    lattice,
    axis,
    side,
    edge,
    source: plan.traces[0].route[0],
  }
  neighbors.sort(
    (a, b) => Number(hasStraightRow(b)) - Number(hasStraightRow(a)),
  )
  for (const request of neighbors) {
    const choice = yield* placeNeighbor({ request, plan, frame })
    if (!choice) return
    for (const [i, { pad }] of choice.links.entries())
      landingPads.set(choice.plan.escapes[i * 2 + 1], pad)
    plan.escapes.push(...choice.plan.escapes)
    plan.traces.push(...choice.plan.traces)
    plan.input.connections.push(...choice.plan.input.connections)
  }
  const group = [input, ...neighbors]
  return {
    ...input,
    connections: group.flatMap((r) => r.connections),
    buses: group.flatMap((r) => r.buses ?? []),
  }
}

export function neighboringBanks({
  input,
  requests,
  balls,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  balls: Point[]
}): SimpleRouteJson[] {
  return requests.filter(
    (r) =>
      r !== input &&
      r.connections.every((c) =>
        balls.some((p) => distance(p, c.pointsToConnect[1]) < 1e-6),
      ),
  )
}
