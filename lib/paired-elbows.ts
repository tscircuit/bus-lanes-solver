import {
  applyToPoint,
  compose,
  rotate,
  scale,
  translate,
} from "transformation-matrix"
import type { Connection, SimpleRouteJson, Point, Trace, Wire } from "./types"
import { pairCouplingReports } from "./pair-coupling"
import { offsetPath } from "./coupled-pair-routing"
import { distance, length, segmentDistance } from "./geometry"
import type { CopperConflictIndex } from "./copper-conflict-index"
import { VectorScene, routeCopper, type Copper } from "./vector-scene"

type Pair = NonNullable<SimpleRouteJson["differentialPairs"]>[number]
interface LaunchEnd {
  center: Point
  heading: number
  shoulder: number
  taper: number
}

const directions = Array.from({ length: 8 }, (_, i) => ({
  x: Math.cos((i * Math.PI) / 4),
  y: Math.sin((i * Math.PI) / 4),
}))

function advance({
  point,
  direction,
  distance,
}: {
  point: Point
  direction: Point
  distance: number
}): Point {
  const unitToBoardTransform = compose(
    translate(point.x, point.y),
    scale(distance),
  )
  return applyToPoint(unitToBoardTransform, direction)
}

function cross(a: Point, b: Point): number {
  return a.x * b.y - a.y * b.x
}

// The order of the two lands fixes the approach direction for each
// polarity. At opposite ends of a pair these directions can be reversed.
function approach({
  a,
  b,
  pitch,
  shoulder,
}: {
  a: Point
  b: Point
  pitch: number
  shoulder: number
}): LaunchEnd | undefined {
  const heading =
    (Math.round((Math.atan2(a.y - b.y, a.x - b.x) * 4) / Math.PI) + 6) % 8
  const v = directions[heading]
  const taper = (distance(a, b) - pitch) / 2
  if (taper < 0 || Math.abs((a.x - b.x) * v.x + (a.y - b.y) * v.y) > 1e-6)
    return
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    heading,
    shoulder,
    taper,
  }
}

function* turns({
  steps,
  end,
  remaining,
}: {
  steps: number[]
  end: number
  remaining: number
}): Generator<number[]> {
  const start = steps.at(-1)!
  if (start === end && steps.length > 1) yield steps
  if (
    !remaining ||
    Math.min((start - end + 8) % 8, (end - start + 8) % 8) > remaining
  )
    return
  for (const turn of [-1, 1])
    yield* turns({
      steps: [...steps, (start + turn + 8) % 8],
      end,
      remaining: remaining - 1,
    })
}

interface Spine {
  points: Point[]
  score: number
  polarity: number
}

// Reserve one pitch per segment so the inside rail fits every miter.
// Two nonparallel segments then absorb the remaining displacement.
function* fitSegments({
  from,
  to,
  axes,
  pitch,
  polarity,
}: {
  from: Point
  to: Point
  axes: Point[]
  pitch: number
  polarity: number
}): Generator<Spine> {
  const residual = { x: to.x - from.x, y: to.y - from.y }
  for (const axis of axes) {
    residual.x -= pitch * axis.x
    residual.y -= pitch * axis.y
  }
  for (const [i, a] of axes.entries()) {
    for (let j = i + 1; j < axes.length; j++) {
      const b = axes[j]
      const det = cross(a, b)
      if (Math.abs(det) < 1e-6) continue
      const first = cross(residual, b) / det
      const second = cross(a, residual) / det
      if (Math.min(first, second) < -1e-7) continue
      const points = [from]
      for (const [k, axis] of axes.entries()) {
        let run = pitch
        if (k === i) run += first
        if (k === j) run += second
        points.push(
          advance({ point: points.at(-1)!, direction: axis, distance: run }),
        )
      }
      // Penalize each extra turn by one pitch.
      yield {
        points,
        score: first + second + axes.length * pitch * 2,
        polarity,
      }
    }
  }
}

function spines({
  a,
  b,
  pitch,
}: {
  a: LaunchEnd
  b: LaunchEnd
  pitch: number
}): Spine[] {
  const result: Spine[] = []
  for (const polarity of [1, -1]) {
    const shift = polarity === 1 ? 0 : 4
    const start = (a.heading + shift) % 8
    const end = (b.heading + shift) % 8
    const from = advance({
      point: a.center,
      direction: directions[start],
      distance: a.shoulder + a.taper,
    })
    const to = advance({
      point: b.center,
      direction: directions[end],
      distance: -b.shoulder - b.taper,
    })
    // A half-turn plus one dogleg. Longer detours belong to the corridor search.
    for (const steps of turns({ steps: [start], end, remaining: 6 })) {
      const axes = steps.map((i) => directions[i])
      result.push(...fitSegments({ from, to, axes, pitch, polarity }))
    }
  }
  return result.sort((a, b) => a.score - b.score)
}

// The inside rail is shorter. Put a single outward fold near an end,
// retaining the matching interval on the other rail for spacing checks.
function* compensate({
  trace,
  mate,
  extra,
  side,
  pitch,
}: {
  trace: Trace
  mate: Trace
  extra: number
  side: number
  pitch: number
}): Generator<[Trace, Trace]> {
  const [first, last] = trace.coupledSection!
  const height = extra / (2 * (Math.SQRT2 - 1))
  const span = 2 * height + pitch
  for (let i = first; i < last; i++) {
    const a = trace.route[i] as Wire
    const b = trace.route[i + 1] as Wire
    const length = distance(a, b)
    if (length < span + pitch) continue
    for (const near of [true, false]) {
      const start = near ? pitch / 2 : length - span - pitch / 2
      // Local +x follows the rail, +y points away from the other rail.
      const foldToBoardTransform = compose(
        translate(a.x, a.y),
        rotate(Math.atan2(b.y - a.y, b.x - a.x)),
        translate(start, 0),
        scale(1, side),
      )
      const lobe = [
        { x: 0, y: 0 },
        { x: height, y: height },
        { x: height + pitch, y: height },
        { x: span, y: 0 },
      ].map((point) => ({ ...a, ...applyToPoint(foldToBoardTransform, point) }))
      const route = [
        ...trace.route.slice(0, i + 1),
        ...lobe,
        ...trace.route.slice(i + 1),
      ]
      const section: [number, number] = near
        ? [i + 4, last + 4]
        : [first, i + 1]
      const mid = {
        ...a,
        ...applyToPoint(foldToBoardTransform, {
          x: near ? span : 0,
          y: -pitch,
        }),
      }
      if (
        distance(mate.route[i], mid) + distance(mid, mate.route[i + 1]) >
        distance(mate.route[i], mate.route[i + 1]) + 1e-6
      )
        continue
      const other = [
        ...mate.route.slice(0, i + 1),
        mid,
        ...mate.route.slice(i + 1),
      ]
      const shared: [number, number] = near ? [i + 1, last + 1] : [first, i + 1]
      yield [
        { ...trace, route, coupledSection: section },
        { ...mate, route: other, coupledSection: shared },
      ]
    }
  }
}

function isClear(
  rails: Trace[],
  {
    edge,
    index,
    occupied,
    clearance,
    gap,
  }: {
    edge: VectorScene
    index: CopperConflictIndex
    occupied: Copper[]
    clearance: number
    gap: number
  },
): boolean {
  const copper = rails.flatMap(routeCopper)
  for (const [i, c] of copper.entries()) {
    if (!edge.boardEdgeIsClear(c.a, c.b)) return false
    for (let j = 0; j < i - 1; j++) {
      const prev = copper[j]
      if (c.owners[0] !== prev.owners[0]) continue
      if (segmentDistance([prev.a, prev.b], [c.a, c.b]) < 1e-7) return false
    }
  }
  return (
    !index.firstConflict(copper, occupied, clearance - 1e-7) &&
    !index.firstConflict(copper, copper, gap - 1e-7)
  )
}

function meetsSpacing(input: SimpleRouteJson, rails: Trace[]): boolean {
  return pairCouplingReports(input, rails).every((report) => report.matched)
}

export function pairedElbows({
  input,
  members,
  pair,
  occupied,
  index,
}: {
  input: SimpleRouteJson
  members: Connection[]
  pair: Pair
  occupied: Copper[]
  index: CopperConflictIndex
}): Trace[] | undefined {
  const layer = members[0].pointsToConnect[0].layer
  const width = members[0].nominalTraceWidth ?? input.minTraceWidth
  if (
    members.some(
      (m) =>
        (m.nominalTraceWidth ?? input.minTraceWidth) !== width ||
        m.pointsToConnect.some((p) => p.layer !== layer),
    )
  )
    return
  const edge = new VectorScene(input, members[0], width, [])
  const gap =
    pair.traceGap ?? input.defaultObstacleMargin ?? input.minTraceWidth
  const pitch = width + gap
  const clearance = Math.max(
    input.minViaEdgeToPadEdgeClearance ?? 0,
    input.minTraceToPadEdgeClearance ?? 0,
    input.defaultObstacleMargin ?? 0,
  )
  const shoulder =
    (input.minViaPadDiameter ?? width) / 2 + clearance + width / 2
  const [a, b] = [0, 1].map((i) =>
    approach({
      a: members[0].pointsToConnect[i],
      b: members[1].pointsToConnect[i],
      pitch,
      shoulder,
    }),
  )
  if (!a || !b) return
  // An aligned pair already has a straight corridor. Do not introduce
  // turns just to redistribute its approach lengths.
  const displacement = {
    x: b.center.x - a.center.x,
    y: b.center.y - a.center.y,
  }
  if (
    a.heading === b.heading &&
    Math.abs(cross(directions[a.heading], displacement)) < 1e-7
  )
    return
  const clearanceContext = { edge, index, occupied, clearance, gap }
  for (const { points, polarity } of spines({ a, b, pitch })) {
    const rails = members.map((c, i): Trace => {
      const path = offsetPath(
        points,
        ((i === 0 ? 1 : -1) * polarity * pitch) / 2,
      )
      const [p, q] = c.pointsToConnect
      const start = advance({
        point: p,
        direction: directions[a.heading],
        distance: polarity * shoulder,
      })
      const end = advance({
        point: q,
        direction: directions[b.heading],
        distance: -polarity * shoulder,
      })
      const route = [p, start, ...path, end, q].map(
        ({ x, y }): Wire => ({ x, y, width, layer, route_type: "wire" }),
      )
      return {
        type: "pcb_trace",
        pcb_trace_id: "pair_" + c.name,
        connection_name: c.name,
        route,
        coupledSection: [2, route.length - 3],
      }
    })
    if (!isClear(rails, clearanceContext)) continue
    const lengths = rails.map((t) => length(t.route))
    const skew = Math.abs(lengths[0] - lengths[1])
    if (skew < 1e-7) {
      if (meetsSpacing(input, rails)) return rails
      continue
    }
    const short = Number(lengths[1] < lengths[0])
    const side = short === 0 ? polarity : -polarity
    for (const [adjusted, mate] of compensate({
      trace: rails[short],
      mate: rails[1 - short],
      extra: skew,
      side,
      pitch,
    })) {
      const tuned = rails.slice()
      tuned[short] = adjusted
      tuned[1 - short] = mate
      if (isClear(tuned, clearanceContext) && meetsSpacing(input, tuned))
        return tuned
    }
  }
}
