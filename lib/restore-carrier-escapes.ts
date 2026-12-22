import {
  type Site,
  type Launch,
  siteWithCopper,
  escapeSitesConflict,
  expandLaunchSites,
  getBlockingLaunches,
  placeLaunch,
} from "./carrier-escape-sites"
import { distance, length } from "./geometry"
import { initialSignalDogbones } from "./initial-signal-dogbones"
import { remainingPlaneSites } from "./remaining-plane-sites"
import { canRouteCoupled } from "./resite-uncoupled-pair-dogbones"
import { signalWidth } from "./repair-bus-dogbones"
import type { RematchedSignalDogbones } from "./rematch-trapped-signal-dogbones"
import type {
  Connection,
  ConnectionName,
  Obstacle,
  SimpleRouteJson,
  Trace,
} from "./types"

type DifferentialPair = NonNullable<
  SimpleRouteJson["differentialPairs"]
>[number]

// Bound the local search independently of package size. Exhausting the
// probe keeps the original launch for the normal coupled router to try.
const MAX_PAIR_LAYOUTS = 8
const LOCAL_PROBE_STEPS = 1_000

interface PairEnd {
  cost: number
  sites: [Launch, Site][]
}

function* pairEndOptions({
  input,
  launches,
  pair,
  limit,
}: {
  input: SimpleRouteJson
  launches: Launch[]
  pair: Launch[]
  limit: number
}): Generator<void, PairEnd[][]> {
  const others = launches.filter((l) => !pair.includes(l))
  const ends: PairEnd[][] = []
  for (const end of [0, 1]) {
    const [left, right] = pair.filter((l) => l.end === end)
    const aSites = (yield* expandLaunchSites(input, launches, left)).filter(
      (s) => !getBlockingLaunches(input, others, s).length,
    )
    const bSites = (yield* expandLaunchSites(input, launches, right)).filter(
      (s) => !getBlockingLaunches(input, others, s).length,
    )
    const options: PairEnd[] = []
    for (const a of aSites) {
      for (const b of bSites) {
        const cost = a.length + b.length + distance(a.point, b.point)
        if (options.length === limit && cost >= options[limit - 1].cost)
          continue
        if (escapeSitesConflict(input, a, b)) continue
        options.push({
          cost,
          sites: [
            [left, a],
            [right, b],
          ],
        })
        options.sort((a, b) => a.cost - b.cost)
        if (options.length > limit) options.pop()
      }
    }
    ends.push(options)
  }
  return ends
}

function handoffs(
  input: SimpleRouteJson,
  launches: Launch[],
  replacements = new Map<Launch, Site>(),
): RematchedSignalDogbones {
  const site = (item: Launch) => replacements.get(item) ?? item.site!
  return {
    connections: input.connections.map((connection) => ({
      ...connection,
      pointsToConnect: launches
        .filter((l) => l.connection === connection)
        .map((l) => site(l).point),
    })),
    escapes: launches.map((l) => site(l).escape),
  }
}

function* compactPair({
  input,
  launches,
  members,
  probe,
}: {
  input: SimpleRouteJson
  launches: Launch[]
  members: Launch[]
  probe?: DifferentialPair
}): Generator<void, void> {
  const limit = probe ? MAX_PAIR_LAYOUTS : 1
  const [first, last] = yield* pairEndOptions({
    input,
    launches,
    pair: members,
    limit,
  })
  const choices = first.flatMap((a) =>
    last.map((b) => ({ a, b, cost: a.cost + b.cost })),
  )
  choices.sort((a, b) => a.cost - b.cost)
  for (const { a, b } of choices.slice(0, limit)) {
    if (
      a.sites.some(([, s]) =>
        b.sites.some(([, t]) => escapeSitesConflict(input, s, t)),
      )
    )
      continue
    const changes = new Map([...a.sites, ...b.sites])
    if (probe) {
      const plan = handoffs(input, launches, changes)
      const coupled = yield* canRouteCoupled({
        input: {
          ...input,
          connections: plan.connections,
          traces: [...(input.traces ?? []), ...plan.escapes],
        },
        pair: probe,
        maxSteps: LOCAL_PROBE_STEPS,
      })
      if (!coupled) continue
    }
    for (const [item, site] of changes) item.site = site
    return
  }
}

/** A reserved land closes the channel when there is no room for
 * even one conductor with clearance on both sides. */
function pinchesLaunch(
  input: SimpleRouteJson,
  member: Launch,
  sites: Obstacle[],
): boolean {
  const gap =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const width = signalWidth(input, member.connection)
  const via = member.site!.escape.route.find((p) => p.route_type === "via")
  if (!via) return false
  const diameter = via.via_diameter ?? input.minViaPadDiameter ?? 0.6
  return sites.some(
    (o) => distance(o.center, via) < (diameter + o.width) / 2 + 2 * gap + width,
  )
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
}): Generator<void, RematchedSignalDogbones & { reservations?: Obstacle[] }> {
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
  for (const item of missing) yield* expandLaunchSites(input, launches, item)
  missing.sort((a, b) => a.alternatives!.length - b.alternatives!.length)
  for (const item of missing)
    if (!(yield* placeLaunch(input, launches, item))) return original
  const pairs = (input.differentialPairs ?? [])
    .filter((pair) => pair.maxUncoupledLength !== undefined)
    .map((pair) => ({
      pair,
      members: launches.filter((l) =>
        pair.connectionNames.includes(l.connection.name),
      ),
    }))
    .filter(({ members }) => members.length === 4)
  for (const { members } of pairs) {
    if (isSplayed(members)) yield* compactPair({ input, launches, members })
  }
  const sites = remainingPlaneSites({
    input: params.input,
    escapes: launches.map((l) => l.site!.escape),
  })
  if (!sites.length) return handoffs(input, launches)
  const reserved = { ...input, obstacles: [...input.obstacles, ...sites] }
  for (const { pair, members } of pairs) {
    const adjacent = members.some((m) => pinchesLaunch(input, m, sites))
    if (!adjacent) continue
    for (const m of members) m.alternatives = undefined
    yield* compactPair({ input: reserved, launches, members, probe: pair })
  }
  return { ...handoffs(input, launches), reservations: sites }
}

type DogboneOptions = Parameters<typeof initialSignalDogbones>[1]
type CarrierPlan = RematchedSignalDogbones & {
  input: SimpleRouteJson
  recovered: boolean
}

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
    recovered: false,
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

  let board = input
  let plan = initial
  if (automaticReservations) {
    board = {
      ...input,
      obstacles: input.obstacles.slice(0, -automaticReservations),
    }
    plan = initialSignalDogbones(board, options, attempt)
  }

  const candidate = yield* restoreCarrierEscapes({
    input: board,
    original: {
      connections: plan.connections as Connection[],
      escapes: plan.traces as Trace[],
    },
    targets,
  })
  if (!onTargetLayers(candidate, targets)) return original
  if (candidate.reservations) {
    board = {
      ...board,
      obstacles: [...board.obstacles, ...candidate.reservations],
    }
  }
  return {
    input: board,
    recovered: true,
    connections: candidate.connections,
    escapes: candidate.escapes,
  }
}
