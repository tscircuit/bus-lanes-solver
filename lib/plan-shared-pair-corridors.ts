import { hasSharedPairNets } from "./has-shared-pair-nets"
import { routeAlternateSignalDogbones } from "./alternate-signal-dogbones"
import { signalDogboneOptions, ownedSignalEscapes } from "./repair-bus-dogbones"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { maximumCarrierLength } from "./route-lengths"
import { reserveBusPackageExits } from "./reserve-bus-package-exits"
import {
  pairHasUnroutedNativePads,
  routeCoupledPair,
} from "./coupled-pair-routing"
import { distance, length } from "./geometry"
import { RouteConflictIndex } from "./route-conflict-index"
import { CopperConflictIndex } from "./copper-conflict-index"
import { PAIR_CORRIDOR_STEPS, runBoundedRouting } from "./run-bounded-routing"
import { fixedCopper, type Copper } from "./vector-scene"
import type { ConnectionName, SimpleRouteJson, Trace, Wire } from "./types"

interface Choice {
  id: number
  layer: string
  traces: Trace[]
  length: number
  provisional: boolean
  copper: Array<{ name: ConnectionName; copper: Copper[] }>
  escapes: Trace[]
}

/** A search for new via sites, instead of using the allocated ones. */
interface SiteRematch {
  /** Every connection whose sites move together. */
  connectionNames: readonly ConnectionName[]
  neighbors: Choice[]
  siteAttempt: number
}

/** Moving the via sites of every pair disturbs the routes planned around them,
 * so it has to save at least 5% of the pair copper. */
const maxMovedSiteLengthRatio = 0.95

function shortestPlanLength(plans: Choice[][]): number {
  const lengths = plans.map((plan) =>
    plan.reduce((sum, choice) => sum + choice.length, 0),
  )
  return Math.min(...lengths)
}

/** True when every escape of the first set ends at a via site of the second. */
function haveSameSites(first: Trace[], second: Trace[]): boolean {
  const sites = second.map((escape) => escape.route.at(-1)!)
  return first.every((escape) => {
    const site = escape.route.at(-1)!
    return sites.some((other) => distance(site, other) < 1e-6)
  })
}

type PairSceneKey = string

export interface PairCorridorPlan {
  traces: Trace[]
  escapes: Trace[]
  provisional: boolean
}

/** Grow compatible pair domains together, so a shared-layer pair does not
 * commit to a corridor that cuts through another pair's package approach. */
export function* planSharedPairCorridors(options: {
  input: SimpleRouteJson
  terminalLayers: ReadonlyMap<ConnectionName, string[]>
  freshDogbones?: boolean
  preferPackageOnlyTuning?: boolean
  nativeInput?: SimpleRouteJson
  generatedEscapes?: readonly Trace[]
}): Generator<PairCorridorPlan | undefined> {
  const { input, terminalLayers, freshDogbones = false } = options
  const pairs = input.differentialPairs ?? []
  // Shared electrical branches must keep their joint Fanout handoffs. A
  // per-pair rematch owns only its two independent pad-to-pad connections.
  const nativeInput = hasSharedPairNets(input) ? undefined : options.nativeInput
  const bounded = input.buses?.some((bus) => bus.maxLength !== undefined)
  const domains: Choice[][] = pairs.map(() => [])
  const geometry = pairs.map(() => new Set<string>())
  const tried = new Set<string>()
  const offeredShapes = new Set<string>()
  const fixed = fixedCopper(input)
  const conflicts = new RouteConflictIndex()
  const copperConflicts = new CopperConflictIndex()
  const generatedEscapes = new Set(options.generatedEscapes ?? [])
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const scenes = new Map<PairSceneKey, SimpleRouteJson>()
  const searched = new Set<string>()
  let serial = 0
  const ownersByConnectionName = new Map<
    ConnectionName,
    ReturnType<typeof getConnectionCopperOwners>
  >(
    input.connections.map((connection) => [
      connection.name,
      getConnectionCopperOwners({ input, connection }),
    ]),
  )
  const collides = (a: Choice, b: Choice) =>
    a.copper.some((t) =>
      b.copper.some(
        (r) =>
          !ownersByConnectionName.get(t.name)?.has(r.name) &&
          copperConflicts.firstConflict(t.copper, r.copper, clearance - 1e-8),
      ),
    )
  // The native surface planner benefits from a direct corridor first. Retain
  // the established ordering for the separate inner-layer negotiation path.
  const alternatives: (number | readonly [number, number])[] = freshDogbones
    ? [
        ...(options.preferPackageOnlyTuning ? [0, 100, 2, 3] : [100, 2, 3, 0]),
        1,
        101,
        102,
        103,
        4,
        104,
        5,
        105,
        6,
        106,
        7,
        107,
      ]
    : [1, 2, [0, 1], [1, 0], 0, [0, 2], [2, 0], 3, [1, 2], [2, 1], 4, 5, 6, 7]
  // Prefer corrections inside package approaches. A secondary provisional
  // shape may still help ordinary lanes connect; final pipeline acceptance
  // independently enforces physical coupling outside those approaches.
  const searches = alternatives.flatMap((variant) =>
    (freshDogbones && options.preferPackageOnlyTuning
      ? [false, true]
      : [false]
    ).map((allowProvisionalPairTuning) => ({
      variant,
      allowProvisionalPairTuning,
    })),
  )
  const pairLayers = (index: number) => {
    const members = pairs[index].connectionNames.map(
      (name) =>
        input.connections.find((connection) => connection.name === name)!,
    )
    const layers = terminalLayers
      .get(members[0].name)
      ?.filter((layer) =>
        members.every((member) =>
          terminalLayers.get(member.name)?.includes(layer),
        ),
      ) ?? [members[0].pointsToConnect[0].layer]
    return layers.filter(
      (layer) => !input.allowedLayers || input.allowedLayers.includes(layer),
    )
  }
  function* searchChoice({
    index,
    layer,
    variant,
    allowProvisionalPairTuning,
    rematch,
  }: {
    index: number
    layer: string
    variant: number | readonly [number, number]
    allowProvisionalPairTuning: boolean
    rematch?: SiteRematch
  }): Generator<undefined, void> {
    const searchKey = JSON.stringify([
      index,
      layer,
      variant,
      allowProvisionalPairTuning,
    ])
    if (!rematch && searched.has(searchKey)) return
    if (!rematch) searched.add(searchKey)
    const pair = pairs[index]
    const reserved = typeof variant === "number" && variant >= 100
    const sceneKey = JSON.stringify([index, layer, reserved])
    const needsNativeAccess = pair.maxUncoupledLength !== undefined
    const nativeMembers = nativeInput?.connections.filter((connection) =>
      pair.connectionNames.includes(connection.name),
    )
    const useNative =
      needsNativeAccess &&
      nativeInput &&
      pairHasUnroutedNativePads(nativeInput, pair) &&
      nativeMembers?.every((connection) =>
        connection.pointsToConnect.every((point) => point.layer === layer),
      )
    const sceneConnections = needsNativeAccess
      ? (nativeInput?.connections ?? input.connections)
      : input.connections
    let local = scenes.get(sceneKey) ?? {
      ...input,
      connections: sceneConnections.map((connection) => {
        if (!pair.connectionNames.includes(connection.name)) return connection
        if (useNative)
          return nativeMembers!.find(
            (member) => member.name === connection.name,
          )!
        const allocated =
          input.connections.find((member) => member.name === connection.name) ??
          connection
        return {
          ...allocated,
          pointsToConnect: allocated.pointsToConnect.map((point) => ({
            ...point,
            layer,
          })),
        }
      }),
      traces: nativeInput
        ? input.traces?.filter(
            (trace) =>
              !generatedEscapes.has(trace) ||
              (!useNative &&
                pair.connectionNames.includes(trace.connection_name!)),
          )
        : input.traces,
    }
    scenes.set(sceneKey, local)
    let ownEscapes = (local.traces ?? []).filter(
      (escape) =>
        generatedEscapes.has(escape) &&
        pair.connectionNames.includes(escape.connection_name!),
    )
    const allocatedEscapes = ownEscapes
    if (rematch && nativeInput && !useNative) {
      const rematched = rematchPairEscapes({
        nativeInput,
        local,
        rematch,
        pairNames: pair.connectionNames,
        layer,
      })
      if (!rematched) {
        yield
        return
      }
      local = rematched.input
      ownEscapes = rematched.escapes
    }
    // Without neighbors to avoid, unmoved sites repeat a known corridor.
    if (
      rematch?.neighbors.length === 0 &&
      haveSameSites(ownEscapes, allocatedEscapes)
    ) {
      yield
      return
    }
    const localFixed =
      local.traces === input.traces ? fixed : fixedCopper(local)
    const neighborCopper = (rematch?.neighbors ?? []).flatMap((choice) =>
      choice.copper.flatMap((record) => record.copper),
    )
    const search = runBoundedRouting(
      routeCoupledPair(
        local,
        pair,
        reserved
          ? [
              ...localFixed,
              ...neighborCopper,
              ...reserveBusPackageExits(local, pair),
            ]
          : [...localFixed, ...neighborCopper],
        {
          copper: [],
          penalty: 0,
          terminalLayers,
          preferPackageOnlyTuning: options.preferPackageOnlyTuning,
          allowProvisionalPairTuning,
          ...(typeof variant === "number"
            ? { variant: reserved ? variant - 100 : variant }
            : { handoffOffsets: variant }),
        },
      ),
      PAIR_CORRIDOR_STEPS,
    )
    let state = search.next()
    try {
      while (!state.done) {
        yield undefined
        state = search.next()
      }
    } finally {
      if (!state.done) search.return(null)
    }
    if (!state.value) return
    if (
      bounded &&
      state.value.some(
        (trace) =>
          length(trace.route) >
          maximumCarrierLength(input, trace.connection_name!) + 1e-7,
      )
    )
      return
    const key = JSON.stringify([
      allowProvisionalPairTuning,
      state.value.map((t) => t.route),
    ])
    if (geometry[index].has(key)) return
    geometry[index].add(key)
    domains[index].push({
      id: serial++,
      layer,
      provisional: allowProvisionalPairTuning,
      traces: state.value,
      escapes: ownEscapes,
      length: state.value.reduce((sum, t) => sum + length(t.route), 0),
      copper: state.value.map((trace) => ({
        name: trace.connection_name!,
        copper: fixedCopper({
          ...local,
          obstacles: [],
          traces: [
            trace,
            ...ownEscapes.filter(
              (escape) => escape.connection_name === trace.connection_name,
            ),
          ],
        }),
      })),
    })
  }
  const preferredSearches = []
  if (
    freshDogbones &&
    options.preferPackageOnlyTuning &&
    hasSharedPairNets(input)
  )
    preferredSearches.push(
      ...searches
        .slice(0, 2)
        .map((search) => ({ ...search, firstLayerOnly: true })),
    )
  const orderedSearches = [
    ...preferredSearches,
    ...searches.map((search) => ({ ...search, firstLayerOnly: false })),
  ]
  for (const {
    variant,
    allowProvisionalPairTuning,
    firstLayerOnly,
  } of orderedSearches) {
    const hasUnplannedPairs = domains.some((choices) => choices.length === 0)
    for (const index of pairs.keys()) {
      // Movable, bounded pair approaches need one candidate per pair before
      // expanding alternatives. Keep assigned-site domains growing normally.
      if (
        nativeInput &&
        pairs[index].maxUncoupledLength !== undefined &&
        hasUnplannedPairs &&
        domains[index].length > 0
      )
        continue
      let layers = pairLayers(index)
      if (firstLayerOnly) layers = layers.slice(0, 1)
      for (const layer of layers)
        yield* searchChoice({
          index,
          layer,
          variant,
          allowProvisionalPairTuning,
        })
    }
    if (bounded)
      for (const choices of domains) choices.sort((a, b) => a.length - b.length)
    const plans: Choice[][] = []
    const visit = (selected: Choice[], index: number) => {
      if (plans.length >= 256) return
      if (index === domains.length) {
        const key = JSON.stringify([
          selected.some((choice) => choice.provisional),
          selected
            .flatMap((choice) => choice.traces)
            .map((trace) => trace.route),
        ])
        if (!tried.has(key)) plans.push(selected)
        return
      }
      for (const choice of domains[index])
        if (!selected.some((other) => collides(choice, other)))
          visit([...selected, choice], index + 1)
    }
    visit([], 0)
    const isBlocked =
      freshDogbones &&
      options.preferPackageOnlyTuning &&
      !plans.length &&
      domains.every((choices) => choices.length) &&
      (!nativeInput || !allowProvisionalPairTuning)
    // Independent shortest corridors can block one another on every offered
    // combination. Give each pair one bounded attempt around the other pairs'
    // best choices instead of repeating only unconstrained searches.
    if (isBlocked) {
      let repairs = 0
      const pairRepairLimit = nativeInput ? 4 : 2
      const repairLimit = pairs.length * pairRepairLimit
      for (
        let index = pairs.length - 1;
        index >= 0 && !plans.length && repairs < repairLimit;
        index--
      ) {
        let pairRepairs = 0
        const neighborChoices: Choice[][] = []
        const selectNeighbors = (selected: Choice[], other: number) => {
          if (neighborChoices.length >= pairs.length) return
          if (other === pairs.length) {
            neighborChoices.push(selected)
            return
          }
          if (other === index) return selectNeighbors(selected, other + 1)
          let extended = false
          for (const choice of domains[other].toReversed())
            if (!selected.some((neighbor) => collides(choice, neighbor))) {
              extended = true
              selectNeighbors([...selected, choice], other + 1)
            }
          if (!extended) selectNeighbors(selected, other + 1)
        }
        selectNeighbors([], 0)
        neighborChoices.sort((first, second) => second.length - first.length)
        for (const neighbors of neighborChoices) {
          if (
            domains[index].some(
              (choice) =>
                !neighbors.some((neighbor) => collides(choice, neighbor)),
            )
          )
            continue
          const nativeLayer = nativeInput?.connections.find((connection) =>
            pairs[index].connectionNames.includes(connection.name),
          )?.pointsToConnect[0].layer
          const repairLayers = pairLayers(index).flatMap((layer) => {
            if (!nativeInput || layer === nativeLayer) return [layer]
            // The existing Fanout matcher offers four routing-frame quadrants.
            return [layer, layer, layer, layer]
          })
          for (const layer of repairLayers) {
            if (repairs >= repairLimit || pairRepairs >= pairRepairLimit) break
            repairs++
            pairRepairs++
            yield* searchChoice({
              index,
              layer,
              variant,
              allowProvisionalPairTuning,
              rematch: {
                connectionNames: pairs[index].connectionNames,
                neighbors,
                siteAttempt: pairRepairs - 1,
              },
            })
            visit([], 0)
            if (plans.length) break
          }
          if (plans.length || pairRepairs >= pairRepairLimit) break
        }
      }
    }
    // The allocated via sites can put one pair in the direct path of another.
    // Offer the sites of the other quadrants too, so that a detour is not the
    // only way around it.
    if (isBlocked && nativeInput) {
      const repairedPlans = plans.splice(0)
      const repairedDomains = domains.map((choices) => [...choices])
      const repairedGeometry = geometry.map((keys) => new Set(keys))
      const connectionNames = pairs.flatMap((pair) => pair.connectionNames)
      for (const siteAttempt of [0, 1, 2, 3])
        for (const index of pairs.keys())
          yield* searchChoice({
            index,
            layer: pairLayers(index)[0],
            variant,
            allowProvisionalPairTuning,
            rematch: { connectionNames, neighbors: [], siteAttempt },
          })
      visit([], 0)
      const maxLength =
        maxMovedSiteLengthRatio * shortestPlanLength(repairedPlans)
      if (shortestPlanLength(plans) > maxLength) {
        // Forget the moved sites, so that no later pass prefers them either.
        plans.splice(0, plans.length, ...repairedPlans)
        domains.splice(0, domains.length, ...repairedDomains)
        geometry.splice(0, geometry.length, ...repairedGeometry)
      }
    }
    const busNames = new Set(input.buses?.flatMap((bus) => bus.connectionNames))
    const pairNames = new Set(pairs.flatMap((pair) => pair.connectionNames))
    const costs = new Map(
      plans.map((plan) => [
        plan,
        freshDogbones
          ? input.connections
              .filter((c) => busNames.has(c.name) && !pairNames.has(c.name))
              .reduce(
                (sum, c) =>
                  sum +
                  plan
                    .filter(
                      (choice) => choice.layer === c.pointsToConnect[0].layer,
                    )
                    .flatMap((choice) => choice.traces)
                    .filter((trace) =>
                      conflicts.firstConflict(
                        c.pointsToConnect,
                        trace.route,
                        ((trace.route[0] as Wire).width + input.minTraceWidth) /
                          2 +
                          clearance -
                          1e-8,
                      ),
                    ).length,
                0,
              )
          : 0,
      ]),
    )
    const shapeKey = (plan: Choice[]) =>
      JSON.stringify(
        plan.flatMap((choice) => choice.traces).map((trace) => trace.route),
      )
    plans.sort(
      (a, b) =>
        Number(offeredShapes.has(shapeKey(a))) -
          Number(offeredShapes.has(shapeKey(b))) ||
        costs.get(a)! - costs.get(b)! ||
        a.reduce((sum, c) => sum + c.length, 0) -
          b.reduce((sum, c) => sum + c.length, 0),
    )
    for (const plan of plans) {
      const traces = plan.flatMap((choice) => choice.traces)
      const provisional = plan.some((choice) => choice.provisional)
      const key = JSON.stringify([
        provisional,
        traces.map((trace) => trace.route),
      ])
      if (tried.has(key)) continue
      tried.add(key)
      offeredShapes.add(shapeKey(plan))
      yield {
        traces,
        escapes: plan.flatMap((choice) => choice.escapes),
        provisional,
      }
    }
  }
}

/** A corridor and its solver-owned pad approaches are one candidate. Reuse
 * Fanout's assignment search around the already compatible neighboring pairs. */
function rematchPairEscapes({
  nativeInput,
  local,
  rematch,
  pairNames,
  layer,
}: {
  nativeInput: SimpleRouteJson
  local: SimpleRouteJson
  rematch: SiteRematch
  pairNames: readonly ConnectionName[]
  layer: string
}): { input: SimpleRouteJson; escapes: Trace[] } | null {
  const { connectionNames, neighbors, siteAttempt } = rematch
  const members = nativeInput.connections.filter((connection) =>
    connectionNames.includes(connection.name),
  )
  const request = {
    ...nativeInput,
    connections: members,
    traces: [
      ...(nativeInput.traces ?? []),
      ...neighbors.flatMap((choice) => [...choice.traces, ...choice.escapes]),
    ],
  }
  let generated: ReturnType<typeof routeAlternateSignalDogbones>
  try {
    generated = routeAlternateSignalDogbones(
      request,
      signalDogboneOptions(
        request,
        new Map<ConnectionName, string>(
          members.map((connection) => [connection.name, layer]),
        ),
      ),
      siteAttempt,
    )
  } catch (error) {
    if (
      !(error instanceof Error) ||
      (error.message !== "No collision-free local dogbone assignment" &&
        error.message !== "Local dogbones collide between components" &&
        !error.message.endsWith(": dogbone outside board bounds"))
    )
      throw error
    return null
  }
  const escapes = ownedSignalEscapes(nativeInput, generated.traces).filter(
    (escape) => pairNames.includes(escape.connection_name!),
  )
  return {
    escapes,
    input: {
      ...local,
      connections: local.connections.map((connection) => {
        const generatedConnection = generated.connections.find(
          (member) => member.name === connection.name,
        )
        if (!generatedConnection) return connection
        return {
          ...connection,
          pointsToConnect: generatedConnection.pointsToConnect.map((point) => ({
            ...point,
            layer,
          })),
        }
      }),
      traces: [...(nativeInput.traces ?? []), ...escapes],
    },
  }
}
