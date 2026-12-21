import { advance, joinViaRow, type Corridor } from "./bus-corridor"
import { simplify } from "./geometry"
import { MinHeap } from "./min-heap"
import type { ViaRow } from "./project-via-rows"
import type { Point } from "./types"
import type { VectorScene } from "./vector-scene"

type SearchKey = string
interface Label {
  point: Point
  heading: number
  reverse: number
  launch: ViaRow
  cost: number
  parent?: Label
}
interface Target {
  landing: ViaRow
  arrival: number
}
interface Search {
  grid: number
  count: number
  targets: Target[][]
  queue: MinHeap<Label & { f: number; key: SearchKey }>
  best: Map<SearchKey, number>
}

// A heading and the order across the corridor both affect reachability.
// Only the lookup key is snapped. The emitted path uses exact coordinates.
function enqueue(label: Label, search: Search): void {
  const { point, heading, reverse, cost } = label
  const { grid, count, targets, best, queue } = search
  const key = [
    Math.round(point.x / grid),
    Math.round(point.y / grid),
    heading,
    reverse,
  ].join(",")
  if ((best.get(key) ?? Infinity) <= cost + 1e-8) return
  let estimate = Infinity
  for (const { landing } of targets[reverse]) {
    const dx = Math.abs(landing.center.x - point.x)
    const dy = Math.abs(landing.center.y - point.y)
    const remaining = Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)
    estimate = Math.min(estimate, remaining + landing.length / count)
  }
  if (!Number.isFinite(estimate)) return
  best.set(key, cost)
  queue.push({ ...label, key, f: cost + estimate })
}

function connectTarget({
  label,
  target,
  scene,
  minimum,
}: {
  label: Label
  target: Target
  scene: VectorScene
  minimum: number
}): Corridor | undefined {
  const { point, heading, launch, reverse } = label
  const { landing, arrival } = target
  const end = landing.center
  for (const tail of joinViaRow({ point, heading, end, arrival, minimum })) {
    if (!scene.pathVisible(tail)) continue
    const path = []
    for (let parent = label.parent; parent; parent = parent.parent)
      path.push(parent.point)
    return {
      launch,
      landing,
      path: simplify([...path.reverse(), ...tail]),
      sign: reverse ? -1 : 1,
    }
  }
}

/** Search the entire bank as one wide trace. The first and last directions
 * must be perpendicular to the via rows and agree on the order of the lanes. */
export function* searchBusCorridor({
  launches,
  landings,
  scene,
  pitch,
  radius,
  limit,
}: {
  launches: ViaRow[]
  landings: ViaRow[]
  scene: VectorScene
  pitch: number
  radius: number
  limit: number
}): Generator<Corridor | undefined> {
  if (!launches.length || !landings.length) return
  // A 45° bend uses radius × tan(22.5°) on either side. Leave
  // a short straight section between successive inside corners.
  const minimum = Math.max(pitch, 2 * radius * (Math.SQRT2 - 1) + pitch / 10)
  const grid = Math.max(minimum, 2 * pitch)
  const search: Search = {
    grid,
    count: launches[0].paths.length,
    targets: [[], []],
    queue: new MinHeap(),
    best: new Map(),
  }
  for (const reverse of [0, 1]) {
    for (const landing of landings) {
      const arrival = (landing.heading + 4 * reverse) % 8
      if (
        scene.visible(
          landing.center,
          advance(landing.center, { heading: arrival, run: -minimum }),
        )
      )
        search.targets[reverse].push({ landing, arrival })
    }
    for (const launch of launches) {
      const heading = (launch.heading + 4 * reverse) % 8
      const point = launch.center
      if (scene.visible(point, advance(point, { heading, run: minimum })))
        enqueue(
          {
            point,
            heading,
            launch,
            reverse,
            cost: launch.length / search.count,
          },
          search,
        )
    }
  }
  for (let step = 0; step < limit && search.queue.length; step++) {
    if (step % 256 === 0) yield
    const label = search.queue.pop()
    if (search.best.get(label.key)! < label.cost - 1e-8) continue
    for (const target of search.targets[label.reverse]) {
      const route = connectTarget({ label, target, scene, minimum })
      if (route) yield route
    }
    for (const turn of [0, 1, -1]) {
      if (!label.parent && turn) continue
      const heading = (label.heading + turn + 8) % 8
      const run = heading % 2 ? grid * Math.SQRT2 : grid
      const point = advance(label.point, { heading, run })
      if (!scene.visible(label.point, point)) continue
      const cost = label.cost + run + (turn ? 2 * grid : 0)
      enqueue(
        {
          point,
          heading,
          cost,
          launch: label.launch,
          reverse: label.reverse,
          parent: label,
        },
        search,
      )
    }
  }
}
