import { branchAccess, type BranchAccess } from "./branch-access"
import { planPairTransitions } from "./plan-pair-transitions"
import { rawChannelTrace } from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { length } from "./geometry"
import { refineMatchedPairs } from "./refine-matched-pairs"
import { finishJointSurfaceRoutes } from "./finish-joint-surface-routes"
import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { preferPairCorridors } from "./prefer-pair-corridors"
import { matchCorridors } from "./reserve-branch-pairs"
import { finishPairTiming, finishSurfaceTiming } from "./finish-surface-timing"
import {
  joinedSignalTraces,
  signalLayers,
  type FlexibleSignalState,
} from "./flexible-signal-state"
import { joinSignalEscapes } from "./join-signal-escapes"
import {
  negotiateSurfaceChannels,
  octileDistance,
  type Channel,
} from "./negotiate-surface-channels"
import { retargetGeneratedEscape } from "./retarget-generated-escape"
import { finishSurfaceBridge } from "./route-surface-bridge"
import {
  buildSurfaceChannelGrid,
  type SurfaceChannelGrid,
} from "./surface-channel-grid"
import { hasBusLengthConstraints } from "./route-lengths"
import { viaTravel } from "./trace-length"
import type {
  Connection,
  ConnectionName,
  Point,
  SimpleRouteJson,
  SolverOptions,
  Trace,
  Wire,
} from "./types"
import { fixedCopper } from "./vector-scene"

interface Window {
  reference: number
  skew: number
  budget: number
}

/** Budget one skew window above the longest unobstructed octilinear run.
 * Overlapping constraints share the longest reference and the tightest skew. */
function getWindows(
  native: SimpleRouteJson,
  paired: Set<ConnectionName>,
): Map<ConnectionName, Window> {
  const windows = new Map<ConnectionName, Window>()
  const spans = new Map(
    native.connections.map((c) => [
      c.name,
      octileDistance(c.pointsToConnect[0], c.pointsToConnect[1]),
    ]),
  )
  for (const bus of native.buses ?? []) {
    const skew = bus.maxLengthSkew
    if (!skew || !bus.connectionNames.some((name) => paired.has(name))) continue
    const longest = Math.max(
      ...bus.connectionNames.map((name) => spans.get(name) ?? 0),
    )
    for (const name of bus.connectionNames) {
      const old = windows.get(name)
      windows.set(name, {
        reference: Math.max(old?.reference ?? 0, longest + skew),
        skew: Math.min(old?.skew ?? Infinity, skew),
        budget: Math.max(old?.budget ?? 0, skew),
      })
    }
  }
  return windows
}

function* reserveReferences({
  native,
  seed,
  paired,
  windows,
  outer,
  options,
}: {
  native: SimpleRouteJson
  seed: FlexibleSignalState
  paired: Set<ConnectionName>
  windows: Map<ConnectionName, Window>
  outer: string
  options: SolverOptions
}): Generator<void, FlexibleSignalState | null> {
  const fromLayer = native.connections[0].pointsToConnect[0].layer
  const travel = 2 * viaTravel({ input: native, fromLayer, toLayer: outer })
  const buses = native.buses?.flatMap((bus) => {
    const connectionNames = bus.connectionNames.filter((name) =>
      paired.has(name),
    )
    if (!connectionNames.length) return []
    const projected = { ...bus, connectionNames }
    const window = windows.get(connectionNames[0])
    if (window)
      projected.minLength = Math.max(
        bus.minLength ?? 0,
        window.reference + travel,
      )
    return [projected]
  })
  const retained = seed.retained.map((t) => ({
    ...t,
    route: t.route.map((p) => ({ ...p, layer: outer })),
  }))
  const escapes = seed.escapes.map((t) => retargetGeneratedEscape(t, outer))
  const input = {
    ...native,
    connections: native.connections.filter((c) => paired.has(c.name)),
    buses,
  }
  return yield* finishSurfaceTiming(
    { ...seed, native: input, retained, escapes },
    options,
    { preserveTiming: true },
  )
}

function finishChannels({
  native,
  input,
  paired,
  referencesByName,
  grid,
  channels,
  paths,
}: {
  native: SimpleRouteJson
  input: SimpleRouteJson
  paired: FlexibleSignalState
  referencesByName: ReadonlyMap<ConnectionName, Trace>
  grid: SurfaceChannelGrid
  channels: Channel[]
  paths: { cells: number[] }[]
}): FlexibleSignalState | null {
  const raw = channels.map(({ connection }, i) =>
    rawChannelTrace({ input, connection, grid, cells: paths[i].cells }),
  )
  const fixed = fixedCopper({
    ...input,
    traces: [...(input.traces ?? []), ...raw],
  })
  const traces: Trace[] = []
  const escapes = [...paired.escapes]
  for (const [index, { connection }] of channels.entries()) {
    const route = raw[index].route
    const via = route.find((p) => p.route_type === "via")
    const result = finishSurfaceBridge({
      input,
      connection,
      route,
      reference: referencesByName.get(connection.name),
      bridgeLayer: via?.to_layer ?? grid.layers[1],
      refinementCopper: fixed.filter(
        (item) => !item.owners.includes(connection.name),
      ),
    })
    if (!result) return null
    traces.push(result.carrier)
    if (via) escapes.push(...result.escapes)
    const joined = joinSignalEscapes(result.carrier, result.escapes)
    fixed.push(...fixedCopper({ ...input, obstacles: [], traces: [joined] }))
  }
  return { native, pending: native, retained: paired.retained, escapes, traces }
}

/** An optional first pass for matched banks with a fresh through-via pair.
 * Keep existing pair geometry and barrel sites. Negotiate data and controls
 * together so a locally matched bank cannot seal a neighboring control pad. */
export function* routeMatchedSurfaceChannels({
  native,
  seed,
  options,
}: {
  native: SimpleRouteJson
  seed: FlexibleSignalState
  options: SolverOptions
}): Generator<void, FlexibleSignalState | null> {
  if (
    !native.layerDepths ||
    !native.connections.length ||
    native.buses?.some(
      (bus) => bus.preferredLayer || bus.preferredLayers?.length,
    ) ||
    native.traces?.length ||
    native.allowBlindAndBuriedVias ||
    !seed.retained.length
  )
    return null
  const paired = new Set(
    native.differentialPairs?.flatMap((p) => p.connectionNames),
  )
  if (
    paired.size !== seed.retained.length ||
    seed.retained.some(
      (t) =>
        !paired.has(t.connection_name!) ||
        t.route.some((p) => p.route_type !== "wire"),
    )
  )
    return null
  const physical = getCopperLayerNames(native.layerCount)
  const surface = native.connections[0].pointsToConnect[0].layer
  const outer = surface === "top" ? "bottom" : "top"
  if (
    !physical.includes(outer) ||
    native.connections.some(
      (c) =>
        c.pointsToConnect.length !== 2 ||
        c.pointsToConnect.some((p) => p.layer !== surface) ||
        !signalLayers(native, c).includes(outer),
    )
  )
    return null
  if (
    seed.escapes.length !== paired.size * 2 ||
    seed.escapes.some((t) => {
      const vias = t.route.filter((p) => p.route_type === "via")
      return vias.length !== 1 || !vias[0].layers?.includes(outer)
    })
  )
    return null
  const windows = getWindows(native, paired)
  const connections = native.connections.filter((c) => !paired.has(c.name))
  if (!connections.some((c) => windows.has(c.name))) return null
  connections.sort(
    (a, b) => Number(windows.has(b.name)) - Number(windows.has(a.name)),
  )
  const references = yield* reserveReferences({
    native,
    seed,
    paired,
    windows,
    outer,
    options,
  })
  if (!references) return null
  const initial = yield* routeChannels({
    native,
    references,
    connections,
    windows,
  })
  if (!initial) return null
  const matched = yield* finishJointSurfaceRoutes(initial, options)
  if (!matched) return null
  const balanced = yield* refineMatchedPairs({
    state: matched,
    options,
    pass: "balance",
  })
  const refined = yield* refineControls(balanced, options)
  return yield* refineMatchedPairs({ state: refined, options, pass: "trim" })
}

/** Reserve skew-only pairs together first. If there is no room to route
 * the rest of the field around them, negotiate every signal together. */
export function* routeArrayChannels({
  input: native,
  allocation,
  originalEscapes,
  options,
}: {
  input: SimpleRouteJson
  allocation: SimpleRouteJson
  originalEscapes: Trace[]
  options: SolverOptions
}): Generator<void, FlexibleSignalState | null> {
  if (
    native.traces?.length ||
    native.layerCount !== 2 ||
    native.allowBlindAndBuriedVias ||
    !native.differentialPairs?.length ||
    native.buses?.some(
      (bus) =>
        hasBusLengthConstraints(bus) ||
        bus.preferredLayer ||
        bus.preferredLayers?.length,
    )
  )
    return null
  if (!native.connections[0]?.pointsToConnect[0]?.layer) return null
  const preferred = preferPairCorridors(native)
  for (const input of [preferred, native]) {
    if (!input) continue
    let paired: FlexibleSignalState | null = null
    if (input === preferred) {
      paired = yield* matchCorridors({
        native: input,
        allocation: {
          ...allocation,
          differentialPairs: input.differentialPairs,
        },
        escapes: originalEscapes,
        options,
      })
      if (!paired) continue
    }
    const state = yield* routeAroundPairs(input, paired)
    if (!state) continue
    const finished = yield* finishPairTiming({
      state,
      options,
      preserveTiming: !!paired,
    })
    if (!finished) continue
    const pending = {
      ...finished.pending,
      differentialPairs: native.differentialPairs,
    }
    return { ...finished, native, pending }
  }
  return null
}

function* routeAroundPairs(
  native: SimpleRouteJson,
  paired: FlexibleSignalState | null,
): Generator<void, FlexibleSignalState | null> {
  const surface = native.connections[0].pointsToConnect[0].layer
  const reserved = new Set(paired?.retained.map((t) => t.connection_name))
  const access = branchAccess({
    input: native,
    connections: native.connections.filter((c) => !reserved.has(c.name)),
    references: paired ? joinedSignalTraces(paired) : [],
    width: native.minTraceWidth,
  }).filter(
    ({ connection, reservation }) =>
      !reservation ||
      (connection.pointsToConnect.length === 2 &&
        connection.pointsToConnect.every((pad) => pad.layer === surface)),
  )

  return yield* routeChannels({
    native,
    references: paired ?? {
      native,
      pending: native,
      retained: [],
      traces: [],
      escapes: [],
    },
    connections: access.map(({ connection }) => connection),
    access,
    windows: new Map(),
  })
}

/** Only a single complete differential pair can serve as a group's
 * length guide. Never pick a reference by the order of overlapping buses. */
function getLaneReferences(
  input: SimpleRouteJson,
  paired: Trace[],
): Map<ConnectionName, Trace> {
  const references = new Map<ConnectionName, Trace>()
  if (!paired.length) return references
  const byName = new Map(paired.map((t) => [t.connection_name, t]))
  const ambiguous = new Set<ConnectionName>()
  for (const bus of input.buses ?? []) {
    const members = bus.connectionNames.filter((name) => byName.has(name))
    if (members.length !== 2) continue
    const isPair = input.differentialPairs?.some((pair) =>
      pair.connectionNames.every((name) => members.includes(name)),
    )
    if (!isPair) continue
    const [first, second] = members.map((name) => byName.get(name)!)
    const reference =
      length(first.route) > length(second.route) ? first : second
    for (const name of bus.connectionNames) {
      if (references.has(name) && references.get(name) !== reference)
        ambiguous.add(name)
      references.set(name, reference)
    }
  }
  for (const name of ambiguous) references.delete(name)
  return references
}

function* routeChannels({
  native,
  references,
  connections,
  windows,
  innerLayer,
  access,
}: {
  native: SimpleRouteJson
  references: FlexibleSignalState
  connections: Connection[]
  windows: Map<ConnectionName, Window>
  innerLayer?: string
  access?: BranchAccess[]
}): Generator<void, FlexibleSignalState | null> {
  const surface = native.connections[0].pointsToConnect[0].layer
  const input = { ...native, traces: joinedSignalTraces(references) }
  const grid = buildSurfaceChannelGrid({
    input,
    connections,
    alignLaunches: !!access,
  })
  if (!grid) return null
  const longest = Math.max(
    ...connections.map((c) =>
      octileDistance(c.pointsToConnect[0], c.pointsToConnect[1]),
    ),
  )
  const requested =
    access?.filter((d) => !d.reservation).length ?? connections.length
  const referencesByName = getLaneReferences(native, access ? input.traces : [])
  const channels: Channel[] = connections.map((connection, index) => {
    // A later non-bus request may use the pad layer without a bus carrier.
    if (index >= requested)
      return {
        connection,
        carriers: [1],
        allowDirect: true,
        maxLength: longest * 1.5,
      }
    const window = windows.get(connection.name)
    if (!window) {
      const allowed = signalLayers(native, connection)
      const carriers = grid.layers
        .map((_, i) => i)
        .filter((i) => i > 0 && allowed.includes(grid.layers[i]))
        .filter((i) => !innerLayer || i === 1 || grid.layers[i] === innerLayer)
      // Keep an unrelated long control from setting the detour budget of
      // a short data lane. Allow one full via pitch for each launch.
      const reference = referencesByName.get(connection.name)
      let maxLength = longest * 1.5
      if (reference) {
        const [a, b] = connection.pointsToConnect
        maxLength =
          Math.max(octileDistance(a, b), length(reference.route)) +
          2 * grid.step * grid.pitch
      }
      return {
        connection,
        carriers,
        allowDirect: allowed.includes(surface),
        maxLength,
      }
    }
    const target = window.reference - window.skew / 3
    return {
      connection,
      carriers: [1],
      allowDirect: false,
      maxLength: target + 0.75 * window.skew,
      timing: { target, slack: 0.75 * window.budget },
    }
  })
  if (access) {
    for (const [index, channel] of channels.entries()) {
      channel.pending = access[index].pending
    }
    planPairTransitions({
      pairs: native.differentialPairs,
      channels,
      layers: grid.layers,
    })
  }
  const paths = yield* negotiateSurfaceChannels({
    grid,
    channels,
    dense: !!access,
  })
  if (!paths) return null
  // Reserve the corridor during both smoothing and pair tuning. Remove
  // provisional paths before joining any of the requested bus lanes.
  const planned = channels.splice(requested)
  if (planned.length) {
    const reservations = planned.map(({ connection }, i) =>
      rawChannelTrace({
        input,
        connection,
        grid,
        cells: paths[requested + i].cells,
      }),
    )
    input.traces.push(...reservations)
    native = { ...native, traces: reservations }
  }
  const state = finishChannels({
    native,
    input,
    paired: references,
    referencesByName,
    grid,
    channels,
    paths,
  })
  if (state) state.traces.push(...references.traces)
  return state
}

/** A control can inherit a costly detour around a data route that later
 * moves during length matching. Reopen only the untimed controls and
 * try to keep them on the surfaces plus the deepest inner layer already in
 * use. This reduces unused through-hole barrel without claiming another plane. */
function* refineControls(
  matched: FlexibleSignalState,
  options: SolverOptions,
): Generator<void, FlexibleSignalState> {
  const { native } = matched
  const protectedNames = new Set(
    native.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  for (const bus of native.buses ?? []) {
    if (!hasBusLengthConstraints(bus) && !bus.lengthMatchingPaths?.length)
      continue
    for (const name of bus.connectionNames) protectedNames.add(name)
    for (const name of bus.referenceConnectionNames ?? [])
      protectedNames.add(name)
  }
  const connections = native.connections.filter(
    (c) => !protectedNames.has(c.name),
  )
  if (!connections.length) return matched
  const keep = (trace: Trace) => protectedNames.has(trace.connection_name!)
  const references = {
    ...matched,
    traces: matched.traces.filter(keep),
    escapes: matched.escapes.filter(keep),
  }
  const previous = controlCosts(matched)
  if (!previous.inner) return matched
  const surface = connections[0].pointsToConnect[0].layer
  const depth = (toLayer: string) =>
    viaTravel({ input: native, fromLayer: surface, toLayer })
  const [innerLayer] = [...previous.layers].sort((a, b) => depth(b) - depth(a))
  const candidate = yield* routeChannels({
    native,
    references,
    connections,
    windows: new Map(),
    innerLayer,
  })
  if (!candidate) return matched
  const validated = yield* finishSurfaceTiming(candidate, options, {
    preserveTiming: true,
  })
  if (!validated) return matched
  const next = controlCosts(validated)
  if (
    next.inner >= previous.inner ||
    next.vias > previous.vias ||
    next.wire > previous.wire
  )
    return matched
  return validated
}

function controlCosts(state: FlexibleSignalState): {
  inner: number
  vias: number
  layers: Set<string>
  wire: number
} {
  let inner = 0
  let vias = 0
  let wire = 0
  const layers = new Set<string>()
  for (const trace of joinedSignalTraces(state)) {
    wire += length(trace.route)
    const carrier = trace.route.find(
      (p) => p.route_type === "wire" && p.layer.startsWith("inner"),
    )
    if (carrier?.route_type === "wire") {
      inner++
      layers.add(carrier.layer)
    }
    for (const p of trace.route) if (p.route_type === "via") vias++
  }
  return { inner, vias, layers, wire }
}
