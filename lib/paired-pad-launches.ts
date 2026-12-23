import { pairedElbows } from "./paired-elbows"
import { distance } from "./geometry"
import { signalLayers } from "./flexible-signal-state"
import { signalDogboneOptions } from "./repair-bus-dogbones"
import { canLaunchInPad, getViaInPadEscape } from "./initial-signal-dogbones"
import { fixedCopper, routeCopper } from "./vector-scene"
import { joinSignalEscapes } from "./join-signal-escapes"
import { routeCoupledPair } from "./coupled-pair-routing"
import { CopperConflictIndex } from "./copper-conflict-index"
import { PAIR_CORRIDOR_STEPS, runBoundedRouting } from "./run-bounded-routing"
import { alignCoupledCarriers } from "./tune-coupled-carriers"
import type { PairPaths } from "./route-coupled-carriers"
import type {
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Trace,
} from "./types"

type Pair = NonNullable<SimpleRouteJson["differentialPairs"]>[number]
type Layer = Connection["pointsToConnect"][number]["layer"]

interface Launch {
  pair: Pair
  members: Connection[]
  layers: Layer[]
  span: number
  required: Trace[]
}

function launchOnLayer({
  input,
  members,
  layer,
}: {
  input: SimpleRouteJson
  members: Connection[]
  layer: Layer
}): ReturnType<typeof getViaInPadEscape>[] {
  const options = signalDogboneOptions(
    { ...input, connections: members },
    new Map(members.map((c) => [c.name, layer])),
  )
  return members.map((connection) =>
    getViaInPadEscape({ input, connection, layer, options }),
  )
}

// Only claim a pad site when every legal carrier needs its through barrel.
// A surface terminal on the carrier itself needs no drill.
export function pairedPadLaunches(
  input: SimpleRouteJson,
): Launch[] | undefined {
  if (!input.allowViaInPad || input.allowBlindAndBuriedVias) return
  const launches: Launch[] = []
  const copper = fixedCopper(input)
  const byName = new Map(input.connections.map((c) => [c.name, c]))
  const assigned = new Set<ConnectionName>()
  const options = signalDogboneOptions(input, new Map())
  for (const pair of input.differentialPairs ?? []) {
    const members: Connection[] = []
    for (const name of pair.connectionNames) {
      const connection = byName.get(name)
      if (
        !connection ||
        assigned.has(name) ||
        connection.pointsToConnect.length !== 2
      )
        return
      assigned.add(name)
      members.push(connection)
    }
    const domains = members.map((c) => signalLayers(input, c))
    const pins = members.flatMap((c) => c.pointsToConnect)
    const requiredLayers = new Set<Layer>()
    for (const connection of members) {
      for (const point of connection.pointsToConnect) {
        if (!canLaunchInPad({ input, point, copper, connection, options }))
          requiredLayers.add(point.layer)
      }
    }
    const layers = domains[0].filter(
      (layer) =>
        domains[1].includes(layer) &&
        pins.some((p) => p.layer !== layer) &&
        [...requiredLayers].every((needed) => needed === layer),
    )
    if (!layers.length) return
    const ports = launchOnLayer({ input, members, layer: layers[0] })
    const required = ports
      .flatMap((p) => p.traces)
      .filter((t) => {
        const first = t.route[0]
        return first.route_type === "wire" && !layers.includes(first.layer)
      })
    const span = Math.max(
      ...members.map(({ pointsToConnect: [a, b] }) => distance(a, b)),
    )
    launches.push({ pair, members, layers, span, required })
  }
  return launches.sort((a, b) => b.span - a.span)
}

function* tryLayer({
  input,
  launch,
  layer,
  index,
  occupied,
}: {
  input: SimpleRouteJson
  launch: Launch
  layer: Layer
  index: CopperConflictIndex
  occupied: ReturnType<typeof fixedCopper>
}): Generator<string, PairPaths | undefined> {
  const { members, pair } = launch
  const ports = launchOnLayer({ input, members, layer })
  const escapes = ports.flatMap((p) => p.traces)
  const scene = {
    ...input,
    connections: ports.map((p) => p.connection),
    traces: [...(input.traces ?? []), ...escapes],
  }
  const copper = fixedCopper(scene)
  let rails = pairedElbows({
    input: scene,
    members: scene.connections,
    pair,
    occupied: copper,
    index,
  })
  if (!rails) {
    const corridor = runBoundedRouting(
      routeCoupledPair(scene, pair, copper),
      PAIR_CORRIDOR_STEPS,
    )
    let next = corridor.next()
    while (!next.done) {
      yield "Routing paired pad launches"
      next = corridor.next()
    }
    rails = next.value ?? undefined
  }
  if (!rails) return
  const paths = rails.map((t) => {
    if (!t.connection_name) throw Error("Pair member is missing its connection")
    const owned = escapes.filter((e) => e.connection_name === t.connection_name)
    return {
      ...joinSignalEscapes(t, owned),
      connection_name: t.connection_name,
    }
  })
  const tuned = alignCoupledCarriers({
    input,
    paths,
    pitch: input.minTraceWidth / 2,
  })
  const gap =
    input.defaultObstacleMargin ?? input.minTraceToPadEdgeClearance ?? 0.075
  const candidate = tuned.flatMap(routeCopper)
  if (index.firstConflict(candidate, occupied, gap - 1e-7)) return
  if (index.firstConflict(candidate, candidate, gap - 1e-7)) return
  return tuned
}

export function* routePadLaunches({
  input,
  launches,
}: {
  input: SimpleRouteJson
  launches: Launch[]
}): Generator<string, PairPaths | undefined> {
  const result: PairPaths = []
  const load = new Map<Layer, number>()
  const index = new CopperConflictIndex()
  for (const [i, launch] of launches.entries()) {
    const { pair, layers } = launch
    const pending = launches.slice(i + 1).flatMap((p) => p.required)
    const local = {
      ...input,
      buses: input.buses?.filter((b) =>
        pair.connectionNames.some((n) => b.connectionNames.includes(n)),
      ),
      differentialPairs: [pair],
      traces: [...(input.traces ?? []), ...result, ...pending],
    }
    const occupied = fixedCopper(local)
    const before = result.length
    const byLoad = layers.toSorted(
      (a, b) => (load.get(a) ?? 0) - (load.get(b) ?? 0),
    )
    for (const layer of byLoad) {
      const paths = yield* tryLayer({
        input: local,
        launch,
        layer,
        index,
        occupied,
      })
      if (!paths) continue
      result.push(...paths)
      load.set(layer, (load.get(layer) ?? 0) + 1)
      break
    }
    if (result.length === before) return
  }
  return result
}
