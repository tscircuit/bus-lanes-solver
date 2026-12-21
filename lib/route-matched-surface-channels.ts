import { finishJointSurfaceRoutes } from "./finish-joint-surface-routes"
import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { finishSurfaceTiming } from "./finish-surface-timing"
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
import { connectors } from "./vector-visibility"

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

function rawChannelTrace({
  input,
  grid,
  connection,
  cells,
}: {
  input: SimpleRouteJson
  grid: SurfaceChannelGrid
  connection: Connection
  cells: number[]
}): Trace {
  const { layers, area, width } = grid
  const physical = getCopperLayerNames(input.layerCount)
  const [start, end] = connection.pointsToConnect
  const wire = (p: Point, layer: string): Wire => ({
    x: p.x,
    y: p.y,
    layer,
    route_type: "wire",
    width,
  })
  const route: Trace["route"] = connectors(start, grid.point(cells[0]))[0].map(
    (p) => wire(p, start.layer),
  )
  let layer = start.layer
  for (let i = 1; i < cells.length; i++) {
    const point = grid.point(cells[i])
    const next = layers[Math.floor(cells[i] / area)]
    if (next !== layer) {
      route.push({
        ...point,
        route_type: "via",
        from_layer: layer,
        to_layer: next,
        layers: physical,
        via_diameter: grid.diameter,
        via_hole_diameter: input.minViaHoleDiameter ?? 0.15,
      })
      layer = next
    }
    if (cells[i + 1] - cells[i] !== cells[i] - cells[i - 1])
      route.push(wire(point, layer))
  }
  const tail = connectors(grid.point(cells.at(-1)!), end)[0]
  for (const p of tail.slice(1)) route.push(wire(p, end.layer))
  return {
    type: "pcb_trace",
    pcb_trace_id: connection.name,
    connection_name: connection.name,
    route,
  }
}

function finishChannels({
  native,
  input,
  paired,
  grid,
  channels,
  paths,
}: {
  native: SimpleRouteJson
  input: SimpleRouteJson
  paired: FlexibleSignalState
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
  return yield* refineControls(matched, options)
}

function* routeChannels({
  native,
  references,
  connections,
  windows,
}: {
  native: SimpleRouteJson
  references: FlexibleSignalState
  connections: Connection[]
  windows: Map<ConnectionName, Window>
}): Generator<void, FlexibleSignalState | null> {
  const surface = native.connections[0].pointsToConnect[0].layer
  const input = { ...native, traces: joinedSignalTraces(references) }
  const grid = buildSurfaceChannelGrid({ input, connections })
  if (!grid) return null
  const longest = Math.max(
    ...connections.map((c) =>
      octileDistance(c.pointsToConnect[0], c.pointsToConnect[1]),
    ),
  )
  const channels: Channel[] = connections.map((connection) => {
    const window = windows.get(connection.name)
    if (!window) {
      const allowed = signalLayers(native, connection)
      const carriers = grid.layers
        .map((_, i) => i)
        .filter((i) => i > 0 && allowed.includes(grid.layers[i]))
      return {
        connection,
        carriers,
        allowDirect: allowed.includes(surface),
        maxLength: Math.ceil(longest * 1.5),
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
  const paths = yield* negotiateSurfaceChannels({ grid, channels })
  if (!paths) return null
  const state = finishChannels({
    native,
    input,
    paired: references,
    grid,
    channels,
    paths,
  })
  if (state) state.traces.push(...references.traces)
  return state
}

/** A control can inherit a costly detour around a data route that later
 * moves during length matching. Reopen only the untimed controls and
 * keep the first valid board if the second pass cannot reduce transitions. */
function* refineControls(
  matched: FlexibleSignalState,
  options: SolverOptions,
): Generator<void, FlexibleSignalState> {
  const { native } = matched
  const protectedNames = new Set(
    native.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  for (const bus of native.buses ?? []) {
    if (!hasBusLengthConstraints(bus)) continue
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
  const candidate = yield* routeChannels({
    native,
    references,
    connections,
    windows: new Map(),
  })
  if (!candidate) return matched
  const next = controlCosts(candidate)
  if (next.inner >= previous.inner || next.vias > previous.vias) return matched
  const validated = yield* finishSurfaceTiming(candidate, options, {
    preserveTiming: true,
  })
  return validated ?? matched
}

function controlCosts(state: FlexibleSignalState): {
  inner: number
  vias: number
} {
  let inner = 0
  let vias = 0
  for (const trace of joinedSignalTraces(state)) {
    if (
      trace.route.some(
        (p) => p.route_type === "wire" && p.layer.startsWith("inner"),
      )
    )
      inner++
    for (const p of trace.route) if (p.route_type === "via") vias++
  }
  return { inner, vias }
}
