import { distance, length } from "./geometry"
import { tuningPathIsSelfClear } from "./length-tuning"
import { VectorScene, type Copper } from "./vector-scene"
import type { Connection, Point, SimpleRouteJson, Trace, Wire } from "./types"

function direction(from: Wire, to: Wire): Point {
  const span = distance(from, to)
  if (span === 0) return { x: 0, y: 0 }
  return { x: (to.x - from.x) / span, y: (to.y - from.y) / span }
}

function clearRun(
  route: Trace["route"],
  index: number,
  spacing: number,
): boolean {
  let start = index
  let end = index + 3
  while (start > 0 && route[start - 1].route_type === "wire") start--
  while (end + 1 < route.length && route[end + 1].route_type === "wire") end++
  return tuningPathIsSelfClear(route.slice(start, end + 1), spacing)
}

/** Slide one bevel between perpendicular arms toward the paired lane's length.
 * Extending both arms by d shortens their diagonal by sqrt(2) d. Preserve
 * the via plan, bend count and at least one trace width on each segment.
 * On a tuned pair, move only straight segments outside the coupled trunk. */
export function balanceChannelBends({
  input,
  connection,
  copper,
  route,
  reference,
  approach,
}: {
  input: SimpleRouteJson
  connection: Connection
  copper: Copper[]
  route: Trace["route"]
  reference: Trace
  approach?: Pick<Trace, "coupledSection" | "curvedSegments">
}): Trace["route"] {
  const vias = route.filter((p) => p.route_type === "via")
  const other = reference.route.filter((p) => p.route_type === "via")
  if (
    vias.length !== other.length ||
    vias.some(
      (v, i) =>
        v.from_layer !== other[i].from_layer ||
        v.to_layer !== other[i].to_layer,
    )
  )
    return route
  const desired = (length(reference.route) - length(route)) / (2 - Math.SQRT2)
  const curved = new Set(approach?.curvedSegments)
  const section = approach?.coupledSection
  const scenes = new Map<Wire["layer"], VectorScene>()
  let result = route
  let best = 0
  for (let i = 0; i + 3 < route.length; i++) {
    if (section && i < section[1] && i + 3 > section[0]) continue
    if (curved.has(i + 1) || curved.has(i + 2) || curved.has(i + 3)) continue
    const [a, b, c, d] = route.slice(i, i + 4)
    if (
      a.route_type !== "wire" ||
      b.route_type !== "wire" ||
      c.route_type !== "wire" ||
      d.route_type !== "wire"
    )
      continue
    const { width, layer } = a
    if ([b, c, d].some((p) => p.layer !== layer || p.width !== width)) continue
    const u = direction(a, b),
      w = direction(d, c),
      v = direction(b, c)
    if (Math.abs(u.x * w.x + u.y * w.y) > 1e-8) continue
    if (
      Math.hypot(u.x - w.x - Math.SQRT2 * v.x, u.y - w.y - Math.SQRT2 * v.y) >
      1e-8
    )
      continue

    const longest = (distance(b, c) - width) / Math.SQRT2
    const shortest = width - Math.min(distance(a, b), distance(c, d))
    if (approach) {
      if (desired < shortest || desired > longest) continue
    } else if (shortest > 0 || longest < 0) continue
    const shift = Math.max(shortest, Math.min(longest, desired))
    if (Math.abs(shift) <= best) continue
    let scene = scenes.get(layer)
    if (!scene) {
      scene = new VectorScene(
        input,
        { ...connection, pointsToConnect: [a, d] },
        width,
        copper,
      )
      scenes.set(layer, scene)
    }
    for (
      let step = shift;
      Math.abs(step) > Math.max(best, width / 2);
      step /= 2
    ) {
      const first = { ...b, x: b.x + step * u.x, y: b.y + step * u.y }
      const last = { ...c, x: c.x + step * w.x, y: c.y + step * w.y }
      if (step < shortest || step > longest) break
      if (!scene.pathVisible([a, first, last, d])) continue
      const candidate = route.with(i + 1, first).with(i + 2, last)
      if (!clearRun(candidate, i, scene.margin + width / 2)) continue
      result = candidate
      best = Math.abs(step)
      break
    }
  }
  return result
}
