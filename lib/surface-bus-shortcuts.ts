import { routeOnPadLayer } from "./route-on-pad-layer"
import {
  type FlexibleSignalState,
  joinedSignalTraces,
  replaceSignalCarrier,
} from "./flexible-signal-state"
import { traceLength } from "./trace-length"
import { joinSignalEscapes } from "./join-signal-escapes"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import {
  busLengthReports,
  fixedRouteLength,
  hasBusLengthConstraints,
} from "./route-lengths"
import { routeSurfaceBridgeOnCarriers } from "./route-surface-bridge-on-carriers"
import type { ConnectionName, SimpleRouteJson, Trace } from "./types"

type ShortcutPass = "matched" | "outer_layers" | "untimed" | "pad_layer"

interface ShortcutTarget {
  name: ConnectionName
  totalLengthMm: number
  nextLongest?: number | null
}

/** An untimed group may share a member with a matched bus. Never shorten
 * that member or one side of a pair independently. */
function getProtectedNames(
  input: SimpleRouteJson,
  pass: ShortcutPass,
): Set<ConnectionName> {
  const names = new Set(
    input.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  if (pass === "matched") return names
  for (const bus of input.buses ?? []) {
    if (!hasBusLengthConstraints(bus)) continue
    for (const name of bus.connectionNames) names.add(name)
    for (const name of bus.referenceConnectionNames ?? []) names.add(name)
  }
  return names
}

/** Reserve narrow pad channels for short local runs first. An unnamed
 * neighbor of a bus is never a candidate for rerouting. */
function padLayerTargets(
  input: SimpleRouteJson,
  joined: Trace[],
  excluded: ReadonlySet<ConnectionName>,
): ShortcutTarget[] {
  const members = new Set(input.buses?.flatMap((bus) => bus.connectionNames))
  const targets: ShortcutTarget[] = []
  for (const trace of joined) {
    const name = trace.connection_name
    if (!name || !members.has(name) || excluded.has(name)) continue
    if (!trace.route.some((point) => point.route_type === "via")) continue
    targets.push({ name, totalLengthMm: traceLength(input, trace) })
  }
  return targets.sort((a, b) => a.totalLengthMm - b.totalLengthMm)
}

/** Only the longest member can lower a group's length target. In the outer
 * layer pass we can reclaim inner copper from any eligible control. */
function longestShortcutTarget({
  input,
  joined,
  pass,
  excluded,
}: {
  input: SimpleRouteJson
  joined: Trace[]
  pass: ShortcutPass
  excluded: ReadonlySet<ConnectionName>
}): ShortcutTarget | undefined {
  const inner = new Set<ConnectionName>()
  if (pass === "outer_layers") {
    for (const trace of joined) {
      if (!trace.connection_name || excluded.has(trace.connection_name))
        continue
      if (
        trace.route.some(
          (point) =>
            point.route_type === "wire" && point.layer.startsWith("inner"),
        )
      )
        inner.add(trace.connection_name)
    }
    if (!inner.size) return
  }
  let longest: ShortcutTarget | undefined
  for (const report of busLengthReports(input, joined)) {
    if (pass === "matched" && report.toleranceMm === null) continue
    if (pass !== "matched" && report.toleranceMm !== null) continue
    const lengths = report.lengths
      .filter((member) => pass !== "outer_layers" || inner.has(member.name))
      .sort((a, b) => (b.totalLengthMm ?? 0) - (a.totalLengthMm ?? 0))
    const first = lengths[0]
    if (!first || excluded.has(first.name)) continue
    const totalLengthMm = first.totalLengthMm ?? 0
    if (longest && longest.totalLengthMm >= totalLengthMm) continue
    longest = { name: first.name, totalLengthMm }
    if (pass !== "outer_layers") longest.nextLongest = lengths[1]?.totalLengthMm
  }
  return longest
}

/** Reduce a bus's length target before allocating its shared tuning space.
 * Start with the longest eligible member, holding all other copper fixed.
 * Paired rails remain atomic and immutable. Retain each computed checkpoint:
 * a shorter route can consume tuning space, so full matching must choose a
 * feasible candidate before any geometry is accepted. */
export function* surfaceBusShortcutCandidates(
  previous: FlexibleSignalState,
  options: {
    pass?: ShortcutPass
    maxAttempts?: number
    maxExpansions?: number
  } = {},
): Generator<void, FlexibleSignalState[]> {
  let state = previous
  const candidates = [previous]
  const pass = options.pass ?? "matched"
  const excluded = getProtectedNames(previous.native, pass)
  const joined = joinedSignalTraces(state)
  const direct =
    pass === "pad_layer"
      ? padLayerTargets(state.native, joined, excluded)
      : undefined
  const attempts = options.maxAttempts ?? direct?.length ?? 6
  for (let attempt = 0; attempt < attempts; attempt++) {
    const target = direct
      ? direct[attempt]
      : longestShortcutTarget({
          input: state.native,
          joined,
          pass,
          excluded,
        })
    if (!target) break
    const name = target.name
    excluded.add(name)
    const connection = state.native.connections.find(
      (candidate) => candidate.name === name,
    )
    const old = joined.find((trace) => trace.connection_name === name)
    if (!connection || !old) continue
    const oldLength = traceLength(state.native, old)
    const local = {
      ...state.native,
      traces: [
        ...(state.native.traces ?? []),
        ...joined.filter((trace) => trace.connection_name !== name),
      ],
    }
    if (pass === "outer_layers") {
      const allowed = effectiveCarrierLayers(state.native, connection)
      if (!allowed.includes("top") || !allowed.includes("bottom")) continue
      local.allowedLayers = ["top", "bottom"]
    }
    const ceiling = oldLength - 0.25
    const nextCeiling =
      target.nextLongest === null || target.nextLongest === undefined
        ? ceiling
        : Math.min(
            ceiling,
            target.nextLongest - fixedRouteLength(state.native, name) - 1e-6,
          )
    const search = {
      maxExpansions: options.maxExpansions ?? 750000,
      ...(pass !== "matched" && {
        gridStep: local.minTraceWidth / 4,
        searchPadding: 4,
      }),
    }
    let replacement =
      pass === "pad_layer"
        ? yield* routeOnPadLayer({
            input: local,
            connection,
            maxLength: oldLength,
          })
        : yield* routeSurfaceBridgeOnCarriers({
            input: local,
            connection,
            options: {
              maxLength: nextCeiling,
              ...search,
            },
          })
    if (!replacement && nextCeiling < ceiling - 1e-6)
      replacement = yield* routeSurfaceBridgeOnCarriers({
        input: local,
        connection,
        options: {
          maxLength: ceiling,
          ...search,
        },
      })
    if (!replacement) continue
    const improved = joinSignalEscapes(replacement.carrier, replacement.escapes)
    if (traceLength(state.native, improved) >= oldLength - 0.25 + 1e-8) continue
    joined[joined.indexOf(old)] = improved
    state = replaceSignalCarrier({
      state,
      carrier: replacement.carrier,
      approaches: replacement.escapes,
    })
    if (pass !== "pad_layer") candidates.push(state)
    yield
  }
  if (pass === "pad_layer" && state !== previous) candidates.push(state)
  return candidates
}
