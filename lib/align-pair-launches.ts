import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import { alignDifferentialPairTerminals } from "./align-differential-pair-terminals"
import { routeAlternateSignalDogbones } from "./alternate-signal-dogbones"
import { distance } from "./geometry"
import { octileDistance } from "./negotiate-surface-channels"
import { ownedSignalEscapes, signalDogboneOptions } from "./repair-bus-dogbones"
import { scopeInput } from "./scope-input"
import type {
  Connection,
  ConnectionName,
  SimpleRouteJson,
  Terminal,
  Trace,
} from "./types"

interface Launch {
  pad: Terminal
  site: Terminal
  trace: Trace
}

function launchPairs({
  choices,
  positive,
  negative,
  viaPitch,
}: {
  choices: ReadonlyMap<Terminal, Launch[]>
  positive: Terminal
  negative: Terminal
  viaPitch: number
}): [Launch, Launch][] {
  const pairs: [Launch, Launch][] = []
  for (const p of choices.get(positive) ?? []) {
    for (const n of choices.get(negative) ?? []) {
      if (distance(p.site, n.site) < viaPitch - 1e-8) continue
      pairs.push([p, n])
    }
  }
  return pairs
}

/** Measure the signed order across the direction of travel. Opposite orders
 * require one rail to wrap around a via. Compare the matched span, the extra
 * correction on the shorter rail, and the spread of both launch sites in mm. */
function bestLaunches({
  starts,
  ends,
}: {
  starts: [Launch, Launch][]
  ends: [Launch, Launch][]
}): Launch[] {
  let best: Launch[] = []
  let cost = Infinity
  for (const [p, n] of starts) {
    const a = p.site,
      b = n.site
    for (const [q, m] of ends) {
      const c = q.site,
        d = m.site
      const dx = c.x + d.x - a.x - b.x
      const dy = c.y + d.y - a.y - b.y
      const left = dx * (b.y - a.y) - dy * (b.x - a.x)
      const right = dx * (d.y - c.y) - dy * (d.x - c.x)
      if (left * right <= 0) continue
      const first = octileDistance(a, c),
        second = octileDistance(b, d)
      const score =
        Math.max(first, second) +
        Math.abs(first - second) +
        octileDistance(a, b) +
        octileDistance(c, d)
      if (score >= cost - 1e-8) continue
      best = [p, q, n, m]
      cost = score
    }
  }
  return best
}

function groupLaunches({
  candidates,
  byName,
  targets,
}: {
  candidates: Trace[]
  byName: ReadonlyMap<ConnectionName, Connection>
  targets: ReadonlyMap<ConnectionName, string>
}): Map<Terminal, Launch[]> {
  const choices = new Map<Terminal, Launch[]>()
  for (const trace of candidates) {
    const connection = byName.get(trace.connection_name!)
    const site = trace.route.at(-1)
    if (
      !connection ||
      site?.route_type !== "wire" ||
      site.layer !== targets.get(connection.name)
    )
      continue
    const pad = connection.pointsToConnect.find(
      (p) => distance(p, trace.route[0]) < 1e-8,
    )
    if (!pad || pad.layer === site.layer) continue
    const sites = choices.get(pad) ?? []
    if (sites.some((s) => distance(s.site, site) < 1e-8)) continue
    sites.push({
      pad,
      site: { x: site.x, y: site.y, layer: site.layer },
      trace,
    })
    choices.set(pad, sites)
  }
  return choices
}

/** Each pad gets at most one site from each of four fanout rotations plus
 * its current site. Combine sites within a pair, never across a whole bank. */
export function alignPairLaunches({
  native,
  allocation,
  escapes,
  targets,
  split,
}: {
  native: SimpleRouteJson
  allocation: SimpleRouteJson
  escapes: Trace[]
  targets: Map<ConnectionName, string>
  split: ReadonlySet<ConnectionName>
}): { allocation: SimpleRouteJson; escapes: Trace[] } {
  const original = { allocation, escapes }
  if (native.traces?.length) return original
  const names = new Set(
    native.differentialPairs?.flatMap((p) => p.connectionNames),
  )
  const input = scopeInput(native, names)
  const options = signalDogboneOptions(input, targets)
  const candidates = [...escapes]
  for (let turn = 0; turn < 4; turn++) {
    try {
      const alternative = routeAlternateSignalDogbones(input, options, turn)
      candidates.push(...ownedSignalEscapes(input, alternative.traces))
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "No collision-free local dogbone assignment"
      )
        throw error
    }
  }
  const byName = new Map(input.connections.map((c) => [c.name, c]))
  const choices = groupLaunches({ candidates, byName, targets })
  const chosen = new Map<Terminal, Launch>()
  for (const pair of input.differentialPairs ?? []) {
    if (pair.connectionNames.some((name) => split.has(name))) continue
    const connections = pair.connectionNames.map((name) => byName.get(name)!)
    const aligned = alignDifferentialPairTerminals({
      input: { ...input, connections },
      pair,
    })
    const [[a, b], [c, d]] = pair.connectionNames.map(
      (name) =>
        aligned.connections.find((t) => t.name === name)!.pointsToConnect,
    )
    const viaPitch = options.viaDiameter + options.clearance
    const launches = bestLaunches({
      starts: launchPairs({ choices, positive: a, negative: c, viaPitch }),
      ends: launchPairs({ choices, positive: b, negative: d, viaPitch }),
    })
    for (const launch of launches) chosen.set(launch.pad, launch)
  }
  if (!chosen.size) return original
  const selected = [...chosen.values()].map((l) => l.trace)
  const replaced = new Set(selected.map((trace) => trace.connection_name))
  const updated = [
    ...escapes.filter((trace) => !replaced.has(trace.connection_name)),
    ...selected,
  ]
  const inputSrj = {
    ...input,
    traces: [],
    obstacles: input.obstacles.map((o) => ({ ...o, type: "rect" as const })),
  }
  const traces = updated
    .filter((t) => names.has(t.connection_name!))
    .map((t) => ({ ...t, connection_name: t.connection_name! }))
  if (
    !validateRoutedCopperDrc({
      inputSrj,
      routedSrj: { ...inputSrj, traces },
      clearance: options.clearance,
    }).valid
  )
    return original
  const connections = allocation.connections.map((c) => {
    const pads = byName.get(c.name)?.pointsToConnect
    if (!pads || !chosen.has(pads[0])) return c
    return { ...c, pointsToConnect: pads.map((p) => chosen.get(p)!.site) }
  })
  return { allocation: { ...allocation, connections }, escapes: updated }
}
