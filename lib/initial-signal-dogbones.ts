import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { routeAlternateSignalDogbones } from "./alternate-signal-dogbones"
import { getExtendedPadEscapes } from "./extended-pad-escapes"
import { isNoLocalDogboneAssignment } from "./is-no-local-dogbone-assignment"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import { requestDrillsItsPads } from "./request-drills-its-pads"
import type {
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Terminal,
  Trace,
} from "./types"
import { clearanceToCopper, fixedCopper, type Copper } from "./vector-scene"

type Options = Parameters<typeof routeAlternateSignalDogbones>[1]
type Dogbones = ReturnType<typeof routeAlternateSignalDogbones>

interface ViaInPadEscape {
  connection: Connection
  traces: Trace[]
}

/** A pad big enough to hold the via land without growing. */
function isDrillablePad(params: {
  input: SimpleRouteJson
  point: Terminal
  viaDiameter: number
}): boolean {
  const { input, point, viaDiameter } = params
  return input.obstacles.some(
    (o) =>
      o.componentId &&
      o.layers.includes(point.layer) &&
      Math.hypot(o.center.x - point.x, o.center.y - point.y) < 1e-6 &&
      Math.min(o.width, o.height) >= viaDiameter - 1e-6,
  )
}

/** The pad centre is clear of other nets' copper on every layer a through
 * via would cross. */
function isPadCenterClear(params: {
  connection: Connection
  point: Terminal
  copper: Copper[]
  options: Options
}): boolean {
  const { connection, point, copper, options } = params
  const own = new Set(
    [
      connection.name,
      connection.source_trace_id,
      ...connection.pointsToConnect.map((p) => p.pcb_port_id),
    ].filter((id): id is string => !!id),
  )
  const reach = options.viaDiameter / 2 + options.clearance - 1e-9
  return copper.every(
    (c) =>
      c.owners.some((owner) => own.has(owner)) ||
      clearanceToCopper(point, point, c) >= reach,
  )
}

/** Escapes that drop straight down through the pad to the carrier layer. */
function getViaInPadEscape(params: {
  input: SimpleRouteJson
  connection: Connection
  layer: string
  options: Options
}): ViaInPadEscape {
  const { input, connection, layer, options } = params
  const traces = connection.pointsToConnect.map(
    (point, index): Trace => ({
      type: "pcb_trace",
      pcb_trace_id: `via_in_pad_${connection.name}_${index}`,
      connection_name: connection.name,
      route: [
        {
          route_type: "wire",
          x: point.x,
          y: point.y,
          layer: point.layer,
          width: options.traceWidth,
        },
        {
          route_type: "via",
          x: point.x,
          y: point.y,
          from_layer: point.layer,
          to_layer: layer,
          layers: getCopperLayerNames(input.layerCount),
          via_diameter: options.viaDiameter,
          via_hole_diameter: options.viaHoleDiameter,
        },
        {
          route_type: "wire",
          x: point.x,
          y: point.y,
          layer,
          width: options.traceWidth,
        },
      ],
    }),
  )
  return {
    connection: {
      ...connection,
      pointsToConnect: connection.pointsToConnect.map(({ x, y }) => ({
        x,
        y,
        layer,
      })),
    },
    traces,
  }
}

/** Dogbones for every connection, the via-in-pad ones included. */
function withViaInPadEscapes(params: {
  input: SimpleRouteJson
  dogbones: Dogbones
  viaInPadEscapes: Map<ConnectionName, ViaInPadEscape>
}): Dogbones {
  const { input, dogbones, viaInPadEscapes } = params
  if (!viaInPadEscapes.size) return dogbones
  return {
    connections: input.connections.map(
      (connection) =>
        viaInPadEscapes.get(connection.name)?.connection ??
        dogbones.connections.find(
          (dogbone) => dogbone.name === connection.name,
        )!,
    ),
    traces: [
      ...dogbones.traces,
      ...([...viaInPadEscapes.values()].flatMap(
        (escape) => escape.traces,
      ) as Dogbones["traces"]),
    ],
  }
}

/** A pad-layer route needs no local via. If the preferred carrier allocation
 * fails, keep signals with no legal local via on their allowed native surface.
 * Bus co-location is a preference; differential partners must remain together.
 * Only solver-owned approaches change. Supplied copper remains immutable. */
export function initialSignalDogbones(
  input: SimpleRouteJson,
  options: Options,
  attempt: number,
): ReturnType<typeof routeAlternateSignalDogbones> {
  if (
    options.allowNonAdjacentBoundarySites === undefined &&
    input.differentialPairs?.some(
      (pair) => pair.maxUncoupledLength !== undefined,
    )
  )
    options = { ...options, allowNonAdjacentBoundarySites: true }
  try {
    return routeAlternateSignalDogbones(input, options, attempt)
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== "No collision-free local dogbone assignment"
    )
      throw error
    const targets = new Map(options.targetLayers)
    const available = (c: Connection, layer: string) =>
      (!input.allowedLayers || input.allowedLayers.includes(layer)) &&
      c.pointsToConnect.every(
        (p) =>
          (p.layers ?? [p.layer]).includes(layer) &&
          (p.layers !== undefined || isUnroutedComponentPad(input, c, p)),
      ) &&
      (input.buses ?? []).every(
        (b) =>
          !b.connectionNames.includes(c.name) ||
          !b.allowedLayers ||
          b.allowedLayers.includes(layer),
      )
    const unavailableLocalVia: string[] = []
    const nativeFallbacks: {
      connectionName: string
      fromLayer: string | undefined
      toLayer: string
    }[] = []
    let cohortTrials = 0
    const contextualError = (cause: Error, stage: string) =>
      new Error(
        `${cause.message}; stage=${stage}; attempt=${attempt}; fixedTraces=${input.traces?.length ?? 0}; unavailableLocalVia=${JSON.stringify(unavailableLocalVia)}; nativeFallbacks=${JSON.stringify(nativeFallbacks)}; cohortTrials=${cohortTrials}`,
        { cause },
      )
    let changed = false
    // A signal whose sites between pads are all taken drops through its pad.
    const viaInPadEscapes = new Map<ConnectionName, ViaInPadEscape>()
    let copper: Copper[] | undefined
    for (const c of input.connections) {
      const layer = c.pointsToConnect[0].layer
      if (viaInPadEscapes.has(c.name)) continue
      if (targets.get(c.name) === layer || !available(c, layer)) continue
      const local = {
        ...input,
        connections: [c],
        buses: [],
        differentialPairs: [],
      }
      let hasSite = false
      for (let turn = 0; turn < 4 && !hasSite; turn++) {
        try {
          routeAlternateSignalDogbones(
            local,
            { ...options, targetLayers: targets },
            turn,
          )
          hasSite = true
        } catch {}
      }
      if (hasSite) continue
      unavailableLocalVia.push(c.name)
      const pair = input.differentialPairs?.find((p) =>
        p.connectionNames.includes(c.name),
      )
      const cohort = input.connections.filter((p) =>
        pair ? pair.connectionNames.includes(p.name) : p.name === c.name,
      )
      if (
        input.allowViaInPad === true &&
        cohort.every((p) => {
          const target = targets.get(p.name)
          return (
            target !== undefined &&
            target !== p.pointsToConnect[0].layer &&
            p.pointsToConnect.every(
              (point) =>
                isDrillablePad({
                  input,
                  point,
                  viaDiameter: options.viaDiameter,
                }) &&
                isPadCenterClear({
                  connection: p,
                  point,
                  copper: (copper ??= fixedCopper(input)),
                  options,
                }),
            )
          )
        })
      ) {
        for (const p of cohort)
          viaInPadEscapes.set(
            p.name,
            getViaInPadEscape({
              input,
              connection: p,
              layer: targets.get(p.name)!,
              options,
            }),
          )
        changed = true
        continue
      }
      if (!cohort.every((p) => available(p, layer))) continue
      for (const p of cohort) {
        nativeFallbacks.push({
          connectionName: p.name,
          fromLayer: targets.get(p.name),
          toLayer: layer,
        })
        targets.set(p.name, layer)
      }
      changed = true
    }
    const viaInPadTraces = [...viaInPadEscapes.values()].flatMap(
      (e) => e.traces,
    )
    const base: SimpleRouteJson = viaInPadEscapes.size
      ? {
          ...input,
          connections: input.connections.filter(
            (c) => !viaInPadEscapes.has(c.name),
          ),
          traces: [...(input.traces ?? []), ...viaInPadTraces],
        }
      : input
    const tryTargets = (candidate: Map<string, string>) => {
      try {
        return withViaInPadEscapes({
          input,
          dogbones: routeAlternateSignalDogbones(
            base,
            { ...options, targetLayers: candidate },
            attempt,
          ),
          viaInPadEscapes,
        })
      } catch (failure) {
        if (
          !(failure instanceof Error) ||
          failure.message !== "No collision-free local dogbone assignment"
        )
          throw failure
        return null
      }
    }
    if (changed) {
      const result = tryTargets(targets)
      if (result) return result
    }
    // Nonempty individual site domains do not imply a compatible collective
    // assignment. Relax one eligible native-pad cohort at a time, ordinary
    // signals before pairs, while preserving all supplied copper and layers.
    const cohorts = base.connections.map((c) => new Set([c.name]))
    for (const pair of (input.differentialPairs ?? []).filter(
      (p) => !p.connectionNames.some((name) => viaInPadEscapes.has(name)),
    )) {
      const related = cohorts.filter((cohort) =>
        pair.connectionNames.some((name) => cohort.has(name)),
      )
      const merged = new Set(related.flatMap((cohort) => [...cohort]))
      for (const cohort of related) cohorts.splice(cohorts.indexOf(cohort), 1)
      cohorts.push(merged)
    }
    cohorts.sort((a, b) => a.size - b.size)
    const alternatives = cohorts.flatMap((names) => {
      const members = base.connections.filter((c) => names.has(c.name))
      const layer = members[0].pointsToConnect[0].layer
      return members.every((c) => available(c, layer)) &&
        members.some((c) => targets.get(c.name) !== layer)
        ? [{ members, layer }]
        : []
    })
    // Bound this fallback to at most two trials per eligible cohort rather than
    // enumerating every subset of native/carrier allocations.
    for (const { members, layer } of alternatives) {
      const candidate = new Map(targets)
      for (const member of members) candidate.set(member.name, layer)
      cohortTrials++
      const result = tryTargets(candidate)
      if (result) return result
    }
    if (alternatives.length > 1) {
      const candidate = new Map(targets)
      for (const [index, { members, layer }] of alternatives.entries()) {
        for (const member of members) candidate.set(member.name, layer)
        if (index === 0) continue // Already tried this one-cohort allocation.
        cohortTrials++
        const result = tryTargets(candidate)
        if (result) return result
      }
    }
    throw contextualError(
      error,
      changed ? "native_fallback_assignment" : "preferred_assignment",
    )
  }
}

/** Signals with no legal local via site run between the pads on their own
 * layer to a farther site instead of staying on their native surface, so they
 * still reach their bus's layer. `null` when every signal has a local site,
 * when no farther site exists, or when the request drills its pads. */
export function farEscapeSignalDogbones(
  input: SimpleRouteJson,
  options: Options,
  attempt: number,
): Dogbones | null {
  if (requestDrillsItsPads(input)) return null
  try {
    routeAlternateSignalDogbones(input, options, attempt)
    return null
  } catch (error) {
    if (!isNoLocalDogboneAssignment(error)) throw error
  }
  const extended = getExtendedPadEscapes(input, options)
  if (!extended) return null
  try {
    const rest = initialSignalDogbones(extended.input, options, attempt)
    return {
      connections: rest.connections,
      traces: [...rest.traces, ...(extended.traces as Dogbones["traces"])],
    }
  } catch (error) {
    if (!isNoLocalDogboneAssignment(error)) throw error
    return null
  }
}
