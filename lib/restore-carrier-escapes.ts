import {
  expandedSignalSites,
  generatedEscapeHolesConflict,
  type ExpandedSignalSite,
} from "./expanded-signal-sites"
import { distance, length } from "./geometry"
import { initialSignalDogbones } from "./initial-signal-dogbones"
import { signalWidth } from "./repair-bus-dogbones"
import type { RematchedSignalDogbones } from "./rematch-trapped-signal-dogbones"
import type {
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Trace,
} from "./types"
import { fixedCopper, copperTooClose, type Copper } from "./vector-scene"

interface Site extends ExpandedSignalSite {
  pieces: Copper[]
}

interface Launch {
  connection: Connection
  layer: string
  end: number
  site?: Site
  alternatives?: Site[]
}

function siteWithCopper(
  input: SimpleRouteJson,
  site: ExpandedSignalSite,
): Site {
  const pieces = fixedCopper({ ...input, obstacles: [], traces: [site.escape] })
  return { ...site, pieces }
}

function conflicts(input: SimpleRouteJson, a: Site, b: Site): boolean {
  const gap =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  if (generatedEscapeHolesConflict(input, [a.escape], [b.escape])) return true
  for (const wire of a.pieces) {
    if (
      b.pieces.some(
        (other) =>
          other.layer === wire.layer &&
          copperTooClose(wire.a, wire.b, other, wire.radius + gap - 1e-8),
      )
    )
      return true
  }
  return false
}

function* expand(
  input: SimpleRouteJson,
  launches: Launch[],
  launch: Launch,
): Generator<void, Site[]> {
  if (launch.alternatives) return launch.alternatives
  const { connection, layer } = launch
  const ends = yield* expandedSignalSites({
    input,
    connection,
    targetLayer: layer,
    keepAnnulusOffPad: true,
  })
  for (const item of launches) {
    if (item.connection !== connection) continue
    item.alternatives = ends[item.end]
      .map((site) => siteWithCopper(input, site))
      .sort((a, b) => a.length - b.length)
  }
  return launch.alternatives ?? []
}

function blockers(
  input: SimpleRouteJson,
  launches: Launch[],
  site: Site,
): Launch[] {
  return launches.filter((l) => l.site && conflicts(input, l.site, site))
}

// Prefer free sites. Only move a neighbor when a single exchange frees a
// viable escape, without disturbing any other assigned via.
function* place(
  input: SimpleRouteJson,
  launches: Launch[],
  launch: Launch,
): Generator<void, boolean> {
  const swaps: { site: Site; neighbor: Launch }[] = []
  for (const site of launch.alternatives!) {
    const blocked = blockers(input, launches, site)
    if (!blocked.length) {
      launch.site = site
      return true
    }
    if (blocked.length === 1) swaps.push({ site, neighbor: blocked[0] })
  }
  for (const { site, neighbor } of swaps) {
    for (const alt of yield* expand(input, launches, neighbor)) {
      if (conflicts(input, site, alt)) continue
      if (blockers(input, launches, alt).some((l) => l !== neighbor)) continue
      launch.site = site
      neighbor.site = alt
      return true
    }
  }
  return false
}

function* compactPair(
  input: SimpleRouteJson,
  launches: Launch[],
  pair: Launch[],
): Generator<void, void> {
  const others = launches.filter((l) => !pair.includes(l))
  const replacements = new Map<Launch, Site>()
  for (const end of [0, 1]) {
    const [left, right] = pair.filter((l) => l.end === end)
    const aSites = (yield* expand(input, launches, left)).filter(
      (s) => !blockers(input, others, s).length,
    )
    const bSites = (yield* expand(input, launches, right)).filter(
      (s) => !blockers(input, others, s).length,
    )
    let cost = Infinity
    for (const a of aSites) {
      for (const b of bSites) {
        const score = a.length + b.length + distance(a.point, b.point)
        if (score >= cost || conflicts(input, a, b)) continue
        replacements.set(left, a)
        replacements.set(right, b)
        cost = score
      }
    }
  }
  if (replacements.size !== 4) return
  for (const [item, site] of replacements) {
    for (const [other, candidate] of replacements) {
      if (item !== other && conflicts(input, site, candidate)) return
    }
  }
  for (const [item, site] of replacements) item.site = site
}

function isSplayed(pair: Launch[]): boolean {
  for (const end of [0, 1]) {
    const [a, b] = pair.filter((l) => l.end === end)
    const pitch = distance(
      a.connection.pointsToConnect[end],
      b.connection.pointsToConnect[end],
    )
    if (distance(a.site!.point, b.site!.point) > pitch + 1e-6) return true
  }
  return false
}

/** Restore inner carriers when local via matching has stranded terminals on
 * the pad layer. Widen the search only for those pads and any blockers. */
export function* restoreCarrierEscapes(params: {
  input: SimpleRouteJson
  original: RematchedSignalDogbones
  targets: ReadonlyMap<ConnectionName, string>
}): Generator<void, RematchedSignalDogbones> {
  const { original, targets } = params
  if (
    params.input.allowBlindAndBuriedVias ||
    original.escapes.length === params.input.connections.length * 2
  )
    return original
  // Through barrels can cross non-terminal plane pours. The pour still
  // blocks copper on the pad and carrier layers.
  const occupied = new Set([
    ...targets.values(),
    ...params.input.connections.flatMap((c) =>
      c.pointsToConnect.map((p) => p.layer),
    ),
  ])
  const input = {
    ...params.input,
    obstacles: params.input.obstacles.filter(
      (o) => !o.isCopperPour || o.layers.some((layer) => occupied.has(layer)),
    ),
  }
  const launches: Launch[] = []
  for (const connection of input.connections) {
    const layer = targets.get(connection.name)
    if (!layer || connection.pointsToConnect.length !== 2) return original
    const escapes = original.escapes.filter(
      (t) => t.connection_name === connection.name,
    )
    const width = signalWidth(input, connection)
    for (const [end, pad] of connection.pointsToConnect.entries()) {
      if (pad.layers || pad.layer === layer) return original
      const item: Launch = { connection, layer, end }
      const trace = escapes.find((t) => distance(t.route[0], pad) < 1e-5)
      if (trace) {
        const route = trace.route.map((p) =>
          p.route_type === "wire" ? { ...p, width } : p,
        )
        const point = route.at(-1)!
        if (point.route_type !== "wire" || point.layer !== layer)
          return original
        item.site = siteWithCopper(input, {
          point: { x: point.x, y: point.y, layer },
          escape: { ...trace, route },
          length: length(route),
        })
      }
      launches.push(item)
    }
  }
  const missing = launches.filter((l) => !l.site)
  if (!missing.length) return original
  for (const item of missing) yield* expand(input, launches, item)
  missing.sort((a, b) => a.alternatives!.length - b.alternatives!.length)
  for (const item of missing)
    if (!(yield* place(input, launches, item))) return original
  for (const pair of input.differentialPairs ?? []) {
    if (pair.maxUncoupledLength === undefined) continue
    const members = launches.filter((l) =>
      pair.connectionNames.includes(l.connection.name),
    )
    if (members.length === 4 && isSplayed(members))
      yield* compactPair(input, launches, members)
  }
  return {
    connections: input.connections.map((connection) => ({
      ...connection,
      pointsToConnect: launches
        .filter((l) => l.connection === connection)
        .map((l) => l.site!.point),
    })),
    escapes: launches.map((l) => l.site!.escape),
  }
}

type DogboneOptions = Parameters<typeof initialSignalDogbones>[1]
type CarrierPlan = RematchedSignalDogbones & { input: SimpleRouteJson }

function onTargetLayers(
  plan: RematchedSignalDogbones,
  targets: DogboneOptions["targetLayers"],
): boolean {
  return plan.connections.every((connection) =>
    connection.pointsToConnect.every(
      (p) => p.layer === targets.get(connection.name),
    ),
  )
}

/** Keep the reserved plan unless all terminals can reach their assigned layers.
 * Only automatically suggested sites may be reconsidered. Physical obstacles,
 * previously routed traces and explicit reservations are never released. */
export function* planCarrierEscapes(params: {
  input: SimpleRouteJson
  options: DogboneOptions
  attempt: number
  automaticReservations: number
}): Generator<void, CarrierPlan> {
  const { input, options, attempt, automaticReservations } = params
  const targets = options.targetLayers
  const initial = initialSignalDogbones(input, options, attempt)
  const original = {
    input,
    connections: initial.connections as Connection[],
    escapes: initial.traces as Trace[],
  }
  if (
    input.allowViaInPad ||
    input.allowBlindAndBuriedVias ||
    !input.differentialPairs?.some((p) => p.maxUncoupledLength !== undefined) ||
    onTargetLayers(original, targets)
  )
    return original

  if (!automaticReservations) {
    const restored = yield* restoreCarrierEscapes({ input, original, targets })
    return { input, ...restored }
  }

  const board = {
    ...input,
    obstacles: input.obstacles.slice(0, -automaticReservations),
  }
  const local = initialSignalDogbones(board, options, attempt)
  const candidate = yield* restoreCarrierEscapes({
    input: board,
    original: {
      connections: local.connections as Connection[],
      escapes: local.traces as Trace[],
    },
    targets,
  })
  if (!onTargetLayers(candidate, targets)) return original
  return { input: board, ...candidate }
}
