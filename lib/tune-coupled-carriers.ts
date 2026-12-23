import {
  tuneSmoothLengths,
  IncompleteLengthTuningError,
} from "./smooth-length-tuning"
import { distance } from "./geometry"
import { totalViaTravel, traceLength } from "./trace-length"
import { pairCouplingReports } from "./pair-coupling"
import { tuneSharedCorridors } from "./tune-coupled-lengths"
import type { ConnectionName, SimpleRouteJson, Trace, Wire } from "./types"
import type { PairPaths } from "./route-coupled-carriers"

interface Carrier {
  trace: PairPaths[number]
  rail: Trace
  start: Wire
  end: Wire
  launch: number
  entry: Trace
  exit: Trace
}

function splitLaunches(trace: PairPaths[number]): Carrier {
  const { route } = trace
  const vias = route.filter((p) => p.route_type === "via")
  // A pad on the carrier layer needs no escape. A mixed-face pair
  // can therefore have just one barrel on either side of its corridor.
  const section = trace.coupledSection
  if (!section) throw Error("Missing pair corridor")
  const from =
    route.findLastIndex((p, i) => p.route_type === "via" && i < section[0]) + 1
  const exit = route.findIndex(
    (p, i) => p.route_type === "via" && i > section[1],
  )
  const to = exit < 0 ? route.length : exit
  if (vias.length !== Number(from > 0) + Number(exit >= 0))
    throw Error("Expected one continuous pair carrier")
  const carrier = route.slice(from, to)
  const start = carrier[0],
    end = carrier.at(-1)
  if (
    start?.route_type !== "wire" ||
    end?.route_type !== "wire" ||
    start.layer !== end.layer
  )
    throw Error("Missing pair carrier")
  if (section[0] < from || section[1] >= to)
    throw Error("Shared section must stay on the carrier layer")
  const rail: Trace = {
    ...trace,
    route: carrier,
    coupledSection: [section[0] - from, section[1] - from],
    curvedSegments: trace.curvedSegments?.map((i) => i - from),
  }
  return {
    trace,
    rail,
    start,
    end,
    launch: distance(route[0], start) + distance(route.at(-1)!, end),
    entry: { ...trace, route: route.slice(0, from + 1) },
    exit: { ...trace, route: route.slice(to - 1) },
  }
}

// Estimate a sibling's longest approach before committing the pair. An
// escape directed away from the target costs at most twice its displacement.
// Quantize to an out-and-back grid step. The final checks use actual copper.
function projectedLengths({
  input,
  carriers,
  pitch,
}: {
  input: SimpleRouteJson
  carriers: Carrier[]
  pitch: number
}): Map<ConnectionName, number> {
  const targets = new Map<ConnectionName, number>()
  const manhattan = new Map<ConnectionName, number>()
  const spans = new Map<ConnectionName, number>()
  for (const { name, pointsToConnect } of input.connections) {
    if (pointsToConnect.length !== 2) continue
    const [a, b] = pointsToConnect
    const dx = Math.abs(a.x - b.x),
      dy = Math.abs(a.y - b.y)
    manhattan.set(name, dx + dy)
    spans.set(name, Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy))
  }
  for (const { trace } of carriers)
    targets.set(trace.connection_name, traceLength(input, trace))
  for (const group of input.buses ?? []) {
    if (group.maxLengthSkew === undefined) continue
    const members = new Set(group.connectionNames)
    const reserved = carriers.filter((c) =>
      members.has(c.trace.connection_name),
    )
    if (!reserved.length) continue
    let span = 0
    for (const name of members) {
      if (!targets.has(name)) span = Math.max(span, spans.get(name) ?? 0)
    }
    const forecast = span + 2 * Math.max(...reserved.map((c) => c.launch))
    const increment = 2 * pitch
    const planar = Number(
      (Math.round(forecast / increment) * increment).toFixed(6),
    )
    // Estimate the same layer excursion as the shortest reserved launch.
    // Only the in-plane distance is quantized to the routing pitch.
    const travel = Math.min(
      ...reserved.map(({ trace }) => totalViaTravel(input, trace)),
    )
    // Allow a rectilinear approach for a sibling that needs to escape
    // congestion. A distant upper bound is never itself a tuning target.
    const minimum = group.minLength ?? 0
    const maximum = group.maxLength ?? Infinity
    const margin = Math.min(group.maxLengthSkew / 2, (maximum - minimum) / 2)
    let forecastLength = planar + travel
    if (Number.isFinite(maximum) && span > 0) {
      for (const name of members)
        forecastLength = Math.max(forecastLength, manhattan.get(name) ?? 0)
    }
    const clampToLimits = (length: number): number =>
      Math.min(maximum - margin, Math.max(minimum + margin, length))
    const shortest = Math.min(
      ...reserved.map((c) => traceLength(input, c.trace)),
    )
    if (clampToLimits(forecastLength) - shortest <= group.maxLengthSkew)
      continue
    // The longest sibling only needs the pair to be within the skew limit. The
    // middle of that window takes less copper and still leaves half the limit
    // for a sibling that turns out longer than forecast.
    const target = clampToLimits(forecastLength - group.maxLengthSkew / 2)
    for (const { trace } of reserved) {
      const name = trace.connection_name
      targets.set(name, Math.max(target, targets.get(name)!))
    }
  }
  return targets
}

export function alignCoupledCarriers({
  input,
  paths,
  pitch,
}: {
  input: SimpleRouteJson
  paths: PairPaths
  pitch: number
}): PairPaths {
  if (!paths.length) return []
  const carriers = paths.map(splitLaunches)
  const busTargets = projectedLengths({ input, carriers, pitch })
  const byName = new Map(input.connections.map((c) => [c.name, c]))
  const connections = carriers.map(({ trace, start, end }) => ({
    ...byName.get(trace.connection_name)!,
    pointsToConnect: [start, end],
  }))
  const traces = [
    ...(input.traces ?? []),
    ...carriers.flatMap((c) => [c.entry, c.exit]),
  ]
  const result = carriers.map((c) => c.rail)
  tuneSharedCorridors({
    input: { ...input, traces, connections, buses: [] },
    result,
    // Every other net still has to route around these pairs.
    options: { packMeanders: true, compactLobes: true },
    busTargets,
  })
  const tuned = combine(carriers, result)
  if (pairCouplingReports(input, tuned).some((r) => !r.matched))
    throw Error("Pair tuning exceeded coupling budget")
  return tuned
}

function combine(carriers: Carrier[], result: Trace[]): PairPaths {
  return carriers.map(({ trace, entry, exit }, i) => {
    const shift = entry.route.length - 1
    const [start, end] = result[i].coupledSection!
    const coupledSection: [number, number] = [start + shift, end + shift]
    return {
      ...trace,
      coupledSection,
      curvedSegments: result[i].curvedSegments?.map((j) => j + shift),
      route: [
        ...entry.route.slice(0, -1),
        ...result[i].route,
        ...exit.route.slice(1),
      ],
    }
  })
}

// Retune an existing end lobe from its original chord. Never insert new
// bends inside the shared region, or count a via barrel as extra wire.
function resetApproach(rail: Trace): Trace {
  const end = rail.coupledSection![1]
  if (!rail.curvedSegments?.some((i) => i > end)) return rail
  const a = rail.route[end],
    b = rail.route.at(-1)!
  const dx = Math.abs(a.x - b.x),
    dy = Math.abs(a.y - b.y)
  if (Math.min(dx, dy, Math.abs(dx - dy)) > 1e-6) return rail
  return {
    ...rail,
    route: [...rail.route.slice(0, end + 1), b],
    curvedSegments: rail.curvedSegments.filter((i) => i <= end),
  }
}

export function trimCoupledCarriers({
  paths,
  input,
  copper,
}: {
  paths: PairPaths
  input: SimpleRouteJson
  copper: Trace[]
}): PairPaths {
  if (!paths.length) return []
  const output = paths.slice()
  const byName = new Map(input.connections.map((c) => [c.name, c]))
  const indexByName = new Map(paths.map((p, i) => [p.connection_name, i]))
  for (const pair of input.differentialPairs ?? []) {
    const indices = pair.connectionNames.map((name) => {
      const index = indexByName.get(name)
      if (index === undefined) throw Error("Missing differential pair member")
      return index
    })
    const carriers = indices.map((i) => splitLaunches(paths[i]))
    const layer = carriers[0].start.layer
    const target = Math.max(...carriers.map((c) => traceLength(input, c.trace)))
    const targets = new Map(pair.connectionNames.map((name) => [name, target]))
    const fixed = output.filter((_, i) => !indices.includes(i))
    const connections = carriers.map(({ trace, start, end }) => ({
      ...byName.get(trace.connection_name)!,
      pointsToConnect: [start, end],
    }))
    const local = {
      ...input,
      buses: [],
      connections,
      differentialPairs: [pair],
      obstacles: input.obstacles.filter((o) => o.layers.includes(layer)),
      traces: [
        ...fixed,
        ...copper,
        ...carriers.flatMap((c) => [c.entry, c.exit]),
      ],
    }
    const rails = carriers.map((c) => {
      if (traceLength(input, c.trace) >= target - 1e-8) return c.rail
      return resetApproach(c.rail)
    })
    let result: Trace[]
    try {
      result = tuneSmoothLengths(local, rails, targets, {
        packMeanders: true,
        protectPairedTerminalVias: true,
        maxCandidates: 1000,
      })
    } catch (error) {
      // Trimming is optional. Leave the original rails for the final
      // pad-to-pad skew and coupling checks if no shorter approach fits.
      if (error instanceof IncompleteLengthTuningError) continue
      throw error
    }
    const candidate = combine(carriers, result)
    if (
      pairCouplingReports({ ...local, traces: [] }, candidate).some(
        (r) => !r.matched,
      )
    )
      continue
    indices.forEach((i, j) => {
      output[i] = candidate[j]
    })
  }
  return output
}
