import { CopperConflictIndex } from "./copper-conflict-index"
import { generatedEscapeHolesConflict } from "./expanded-signal-sites"
import { distance, length } from "./geometry"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import { routeAlternateSignalDogbones } from "./alternate-signal-dogbones"
import { routeCoupledPair } from "./coupled-pair-routing"
import type { RematchedSignalDogbones } from "./rematch-trapped-signal-dogbones"
import type { Point, SimpleRouteJson, Terminal, Trace } from "./types"
import { fixedCopper } from "./vector-scene"

type Pair = NonNullable<SimpleRouteJson["differentialPairs"]>[number]
type DogboneOptions = Parameters<typeof routeAlternateSignalDogbones>[1]

/** Search steps after which a coupled pair counts as unable to leave its
 * dogbones coupled. Hopeless sites exhaust thousands of handoff/escape
 * combinations; a coupleable one is found within a few thousand steps. */
const PAIR_PROBE_STEPS = 100_000

/** Search one coupled pair alone, against fixed copper only. */
function* canRouteCoupled(params: {
  input: SimpleRouteJson
  pair: Pair
}): Generator<void, boolean> {
  const { input, pair } = params
  const local = { ...input, connections: structuredClone(input.connections) }
  const search = routeCoupledPair(local, pair, fixedCopper(local), {
    copper: [],
    penalty: 0,
    variant: 0,
  })
  let step = search.next()
  let steps = 0
  try {
    while (!step.done && steps < PAIR_PROBE_STEPS) {
      yield
      steps++
      step = search.next()
    }
  } finally {
    if (!step.done) step = search.return(null)
  }
  return step.value !== null && step.value !== undefined
}

/** The pending phase with the given dogbones placed as fixed copper. */
function getPairProbeInput(params: {
  input: SimpleRouteJson
  nativeTraces: Trace[]
  dogbones: RematchedSignalDogbones
}): SimpleRouteJson {
  const { input, nativeTraces, dogbones } = params
  return {
    ...input,
    connections: dogbones.connections,
    traces: [...nativeTraces, ...dogbones.escapes],
  }
}

/** Positions of a pair's terminals, to recognize a site assignment again. */
function getPairSiteKey(params: {
  connections: { name: string; pointsToConnect: Point[] }[]
  pair: Pair
}): string {
  const { connections, pair } = params
  return JSON.stringify(
    pair.connectionNames.map((connectionName) =>
      connections
        .find((connection) => connection.name === connectionName)
        ?.pointsToConnect.map(({ x, y }) => [x.toFixed(8), y.toFixed(8)]),
    ),
  )
}

/** One dogbone site for a pair and its coupled-pair search. */
interface SiteProbe {
  dogbones: RematchedSignalDogbones
  search: Generator<void, boolean>
  searchSteps: number
  /** Set once the search finishes. */
  canCouple?: boolean
}

/** Advance a site's search until it finishes or has used the step budget. */
function* advanceSiteProbe(params: {
  probe: SiteProbe
  maxSearchSteps: number
}): Generator<void, void> {
  const { probe, maxSearchSteps } = params
  while (probe.canCouple === undefined && probe.searchSteps < maxSearchSteps) {
    const step = probe.search.next()
    if (step.done) {
      probe.canCouple = step.value
      return
    }
    probe.searchSteps++
    yield
  }
}

/** Retry one native endpoint while preserving the other endpoint's fanout.
 * Supplied copper and the other endpoint stay fixed.
 * Coordinates are board-world mm, +X right and +Y up. */
function* getIndependentPairEndSites(params: {
  nativeInput: SimpleRouteJson
  pair: Pair
  dogbones: RematchedSignalDogbones
  dogboneOptions: DogboneOptions
}): Generator<void, RematchedSignalDogbones[]> {
  const { nativeInput, pair, dogbones, dogboneOptions } = params
  const names = new Set(pair.connectionNames)
  const connections = pair.connectionNames.map(
    (name) => nativeInput.connections.find((c) => c.name === name)!,
  )
  const otherEscapes = dogbones.escapes.filter(
    (t) => !names.has(t.connection_name!),
  )
  const targetLayers = new Map(
    dogbones.connections
      .filter((c) => names.has(c.name))
      .map((c) => [c.name, c.pointsToConnect[0].layer]),
  )
  const options = { ...dogboneOptions, targetLayers }
  const choices: RematchedSignalDogbones[] = []
  const conflicts = new CopperConflictIndex()
  const clearance =
    nativeInput.minTraceToPadEdgeClearance ??
    nativeInput.defaultObstacleMargin ??
    0.075
  for (const end of [0, 1]) {
    if (
      !connections.every((c) =>
        isUnroutedComponentPad(nativeInput, c, c.pointsToConnect[end]),
      )
    )
      continue
    const retained = dogbones.escapes.filter((t) => {
      const c = connections.find((c) => c.name === t.connection_name)
      return c && distance(t.route[0], c.pointsToConnect[1 - end]) < 1e-8
    })
    const local = {
      ...nativeInput,
      connections: connections.map((c) => ({
        ...c,
        pointsToConnect: c.pointsToConnect.map((p, i) => {
          if (i === end) return p
          const handoff = dogbones.connections.find((d) => d.name === c.name)!
            .pointsToConnect[i]
          return { ...handoff, layers: [handoff.layer] }
        }),
      })),
      buses: [],
      differentialPairs: [pair],
      traces: [...(nativeInput.traces ?? []), ...otherEscapes, ...retained],
    }
    const alternatives: ReturnType<typeof routeAlternateSignalDogbones>[] = []
    for (let turn = 0; turn < 4; turn++) {
      try {
        alternatives.push(routeAlternateSignalDogbones(local, options, turn))
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "No collision-free local dogbone assignment"
        )
          throw error
      }
      yield
    }
    for (const first of alternatives)
      for (const second of alternatives) {
        const selected = [first, second].map((candidate, i) => ({
          connection: candidate.connections.find(
            (c) => c.name === pair.connectionNames[i],
          )!,
          escapes: candidate.traces.filter(
            (t) => t.connection_name === pair.connectionNames[i],
          ) as Trace[],
        }))
        const copper = selected.map((part) =>
          fixedCopper({
            ...nativeInput,
            obstacles: [],
            traces: part.escapes,
          }),
        )
        if (
          conflicts.firstConflict(copper[0], copper[1], clearance - 1e-8) ||
          generatedEscapeHolesConflict(
            nativeInput,
            selected[0].escapes,
            selected[1].escapes,
          )
        )
          continue
        choices.push({
          connections: dogbones.connections.map(
            (c) =>
              (selected.find((part) => part.connection.name === c.name)
                ?.connection as typeof c) ?? c,
          ),
          escapes: [
            ...otherEscapes,
            ...retained,
            ...selected.flatMap((part) => part.escapes),
          ].map((t) => ({
            ...t,
            source_trace_id:
              connections.find((c) => c.name === t.connection_name)
                ?.source_trace_id ??
              t.source_trace_id ??
              t.connection_name,
          })),
        })
      }
  }
  const score = (proposal: RematchedSignalDogbones) => {
    const points = pair.connectionNames.map(
      (name) =>
        proposal.connections.find((c) => c.name === name)!.pointsToConnect,
    )
    const direction = {
      x:
        (points[0][1].x + points[1][1].x - points[0][0].x - points[1][0].x) / 2,
      y:
        (points[0][1].y + points[1][1].y - points[0][0].y - points[1][0].y) / 2,
    }
    const order = [0, 1].map(
      (end) =>
        -(points[0][end].x - points[1][end].x) * direction.y +
        (points[0][end].y - points[1][end].y) * direction.x,
    )
    // Longitudinally offset rails need extra uncoupled lead before they can
    // enter the shared corridor. Rank that lead together with the fanout.
    const lead = [0, 1].reduce(
      (sum, end) =>
        sum +
        Math.abs(
          (points[0][end].x - points[1][end].x) * direction.x +
            (points[0][end].y - points[1][end].y) * direction.y,
        ) /
          (Math.hypot(direction.x, direction.y) || 1),
      0,
    )
    return [
      Number(order[0] * order[1] <= 0),
      lead +
        proposal.escapes.reduce((sum, trace) => sum + length(trace.route), 0),
    ]
  }
  const ranked = choices.map((candidate) => ({
    candidate,
    score: score(candidate),
  }))
  ranked.sort((a, b) => a.score[0] - b.score[0] || a.score[1] - b.score[1])
  return ranked.map((entry) => entry.candidate)
}

/** Retry only the open endpoint when the other handoff is already supplied. */
function* probeIndependentPairSites(params: {
  nativeInput: SimpleRouteJson
  laneInput: SimpleRouteJson
  pair: Pair
  dogbones: RematchedSignalDogbones
  dogboneOptions: DogboneOptions
  triedSites: Set<string>
}): Generator<void, RematchedSignalDogbones | undefined> {
  const { nativeInput, laneInput, pair, dogbones, dogboneOptions, triedSites } =
    params
  const nativeTraces = nativeInput.traces ?? []
  const independent = yield* getIndependentPairEndSites({
    nativeInput,
    pair,
    dogbones,
    dogboneOptions,
  })
  for (const resited of independent) {
    const siteKey = getPairSiteKey({ connections: resited.connections, pair })
    if (triedSites.has(siteKey)) continue
    triedSites.add(siteKey)
    if (
      !(yield* canRouteCoupled({
        input: getPairProbeInput({
          input: laneInput,
          nativeTraces,
          dogbones: resited,
        }),
        pair,
      }))
    )
      continue
    return resited
  }
}

/** A site assignment that is good for every other signal can still place one
 * differential pair's dogbones where no coupled corridor leaves the package.
 * Reconsider only that pair: every other dogbone stays fixed, and each other
 * site-matcher quadrant is tried for the pair until it couples. */
export function* resiteUncoupledPairDogbones(params: {
  /** The phase as the board supplies it, before any dogbone is placed. */
  nativeInput: SimpleRouteJson
  /** The phase with its terminals moved to the placed dogbones. */
  laneInput: SimpleRouteJson
  escapes: Trace[]
  dogboneOptions: DogboneOptions
}): Generator<void, RematchedSignalDogbones> {
  const { nativeInput, laneInput, escapes, dogboneOptions } = params
  const nativeTraces = nativeInput.traces ?? []
  let dogbones: RematchedSignalDogbones = {
    connections: structuredClone(laneInput.connections),
    escapes: [...escapes],
  }
  const budgetedPairs = (laneInput.differentialPairs ?? []).filter(
    (pair) => pair.maxUncoupledLength !== undefined,
  )
  for (const pair of budgetedPairs) {
    const pairInput = getPairProbeInput({
      input: laneInput,
      nativeTraces,
      dogbones,
    })
    if (yield* canRouteCoupled({ input: pairInput, pair })) continue
    const pairConnections = nativeInput.connections.filter((connection) =>
      pair.connectionNames.includes(connection.name),
    )
    if (pairConnections.length !== pair.connectionNames.length) continue
    const otherEscapes = dogbones.escapes.filter(
      (trace) => !pair.connectionNames.includes(trace.connection_name!),
    )
    const triedSites = new Set([
      getPairSiteKey({ connections: dogbones.connections, pair }),
    ])
    const targetLayers = new Map(
      dogbones.connections
        .filter((connection) => pair.connectionNames.includes(connection.name))
        .map((connection) => [
          connection.name,
          connection.pointsToConnect[0].layer,
        ]),
    )
    const independentProbe = {
      nativeInput,
      laneInput,
      pair,
      dogbones,
      dogboneOptions,
      triedSites,
    }
    const [startCanMove, endCanMove] = [0, 1].map((end) =>
      pairConnections.every((connection) =>
        isUnroutedComponentPad(
          nativeInput,
          connection,
          connection.pointsToConnect[end],
        ),
      ),
    )
    const preferIndependentSites = startCanMove !== endCanMove
    if (preferIndependentSites) {
      const resited = yield* probeIndependentPairSites(independentProbe)
      if (resited) {
        dogbones = resited
        continue
      }
    }
    const probes: SiteProbe[] = []
    for (let turn = 0; turn < 4; turn++) {
      let candidate: ReturnType<typeof routeAlternateSignalDogbones>
      try {
        candidate = routeAlternateSignalDogbones(
          {
            ...nativeInput,
            connections: pairConnections,
            differentialPairs: [pair],
            buses: [],
            traces: [...nativeTraces, ...otherEscapes],
          },
          { ...dogboneOptions, targetLayers },
          turn,
        )
      } catch (error) {
        if (
          !(error instanceof Error) ||
          error.message !== "No collision-free local dogbone assignment"
        )
          throw error
        // This quadrant has no collision-free site for the pair.
        yield
        continue
      }
      yield
      const siteKey = getPairSiteKey({
        connections: candidate.connections,
        pair,
      })
      if (triedSites.has(siteKey)) continue
      triedSites.add(siteKey)
      const resited: RematchedSignalDogbones = {
        connections: dogbones.connections.map((connection) => {
          const replacement = candidate.connections.find(
            (resitedConnection) => resitedConnection.name === connection.name,
          )
          if (!replacement) return connection
          return {
            ...connection,
            pointsToConnect: replacement.pointsToConnect as Terminal[],
          }
        }),
        escapes: [
          ...otherEscapes,
          ...candidate.traces.map((trace) => ({
            ...trace,
            source_trace_id:
              pairConnections.find(
                (connection) => connection.name === trace.connection_name,
              )?.source_trace_id ?? trace.connection_name,
          })),
        ] as Trace[],
      }
      probes.push({
        dogbones: resited,
        search: canRouteCoupled({
          input: getPairProbeInput({
            input: laneInput,
            nativeTraces,
            dogbones: resited,
          }),
          pair,
        }),
        searchSteps: 0,
      })
    }
    // A site that cannot couple only gives up after its full step limit. Search
    // the other sites in turn with a doubling step budget, so one that couples
    // quickly is not kept waiting behind one that never couples. Ties keep the
    // site-matcher quadrant order.
    let coupled: SiteProbe | undefined
    try {
      for (
        let maxSearchSteps = 1;
        !coupled && probes.some((probe) => probe.canCouple === undefined);
        maxSearchSteps *= 2
      )
        for (const probe of probes) {
          yield* advanceSiteProbe({ probe, maxSearchSteps })
          if (probe.canCouple) {
            coupled = probe
            break
          }
        }
    } finally {
      for (const probe of probes)
        if (probe.canCouple === undefined) probe.search.return(false)
    }
    if (coupled) {
      dogbones = coupled.dogbones
      continue
    }
    if (!preferIndependentSites) {
      const resited = yield* probeIndependentPairSites(independentProbe)
      if (resited) dogbones = resited
    }
  }
  return dogbones
}
