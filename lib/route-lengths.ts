import {
  getSignalPathEndpoints,
  measureSignalPath,
} from "./measure-signal-path"
import { minimumMeanLengthTargets } from "./minimum-mean-length-targets"
import { traceLength } from "./trace-length"
import type {
  Bus,
  ConnectionName,
  LengthSkewConstraint,
  SimpleRouteJson,
  Trace,
} from "./types"

export function hasBusLengthConstraints(bus: Bus): boolean {
  return (
    bus.minLength !== undefined ||
    bus.maxLength !== undefined ||
    bus.maxLengthSkew !== undefined
  )
}

export function hasLengthConstraints(input: SimpleRouteJson): boolean {
  return Boolean(
    input.differentialPairs?.length ||
      input.buses?.some(hasBusLengthConstraints),
  )
}

/** Copper already routed for this connection, including any known via travel. */
export function fixedRouteLength(
  input: SimpleRouteJson,
  name: ConnectionName,
): number {
  const connection = input.connections.find(
    (candidate) => candidate.name === name,
  )
  const selectedPath = input.buses
    ?.flatMap((bus) => bus.lengthMatchingPaths ?? [])
    .find((candidate) => candidate.connectionName === name)
  const path =
    selectedPath && getSignalPathEndpoints({ input, path: selectedPath })
  if (path) {
    if (!connection) {
      const measured = measureSignalPath({
        input,
        traces: input.traces ?? [],
        ...path,
      })
      if (measured === null)
        throw Error("A fixed timing reference has no connected endpoint path")
      return measured
    }
    if (connection.pointsToConnect.length > 2) return 0
    let shortest = Infinity
    for (const ends of [
      connection.pointsToConnect,
      connection.pointsToConnect.toReversed(),
    ]) {
      const prefix = measureSignalPath({
        input,
        traces: input.traces ?? [],
        connectionName: name,
        from: path.from,
        to: ends[0],
      })
      const suffix = measureSignalPath({
        input,
        traces: input.traces ?? [],
        connectionName: name,
        from: path.to,
        to: ends[1],
      })
      if (prefix !== null && suffix !== null)
        shortest = Math.min(shortest, prefix + suffix)
    }
    if (!Number.isFinite(shortest))
      throw Error(
        "Fixed handoffs do not connect to the selected timing endpoints",
      )
    return shortest
  }
  return (input.traces ?? [])
    .filter(
      (t) =>
        t.connection_name === name ||
        t.source_trace_id === (connection?.source_trace_id ?? name),
    )
    .reduce((sum, t) => sum + traceLength(input, t), 0)
}
export interface ConnectionLengthReport {
  name: ConnectionName
  carrierLengthMm: number | null
  fixedLengthMm: number
  totalLengthMm: number | null
}

export interface BusLengthReport {
  busId: Bus["busId"]
  minLengthMm: number | null
  aboveMinimumLength: boolean
  maxLengthMm: number | null
  withinLengthLimit: boolean
  toleranceMm: number | null
  skewMm: number | null
  matched: boolean
  lengths: ConnectionLengthReport[]
}

function getConnectionLengthReport({
  input,
  traces,
  bus,
  connectionName,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  bus: Bus
  connectionName: ConnectionName
}): ConnectionLengthReport {
  const route = traces.find((trace) => trace.connection_name === connectionName)
  const path = bus.lengthMatchingPaths?.find(
    (path) => path.connectionName === connectionName,
  )
  const fixedLengthMm = fixedRouteLength(input, connectionName)
  let carrierLengthMm: number | null = null
  if (route) carrierLengthMm = traceLength(input, route)
  let totalLengthMm: number | null = null
  if (path) {
    totalLengthMm = measureSignalPath({
      input,
      traces: [...(input.traces ?? []), ...traces],
      ...getSignalPathEndpoints({ input, path }),
    })
  } else if (carrierLengthMm !== null) {
    totalLengthMm = carrierLengthMm + fixedLengthMm
  }
  return { name: connectionName, carrierLengthMm, fixedLengthMm, totalLengthMm }
}

function getBusSkewMm(
  bus: Bus,
  lengths: ConnectionLengthReport[],
): number | null {
  if (!lengths.every((member) => member.totalLengthMm !== null)) return null
  if (!bus.connectionNames.length) return null
  const comparisonLengthsMm = lengths.map((member) => member.totalLengthMm!)
  if (bus.skewReference === "mean") {
    const meanLengthMm =
      comparisonLengthsMm.reduce((sum, lengthMm) => sum + lengthMm, 0) /
      comparisonLengthsMm.length
    return Math.max(
      ...comparisonLengthsMm.map((lengthMm) =>
        Math.abs(lengthMm - meanLengthMm),
      ),
    )
  }
  if (bus.skewReference !== "references") {
    return Math.max(...comparisonLengthsMm) - Math.min(...comparisonLengthsMm)
  }

  const referenceLengths = lengths.filter((member) =>
    bus.referenceConnectionNames?.includes(member.name),
  )
  const subjectLengths = lengths.filter(
    (member) =>
      bus.connectionNames.includes(member.name) &&
      !bus.referenceConnectionNames?.includes(member.name),
  )
  let maximumSkewMm = 0
  for (const subject of subjectLengths) {
    for (const reference of referenceLengths) {
      maximumSkewMm = Math.max(
        maximumSkewMm,
        Math.abs(subject.totalLengthMm! - reference.totalLengthMm!),
      )
    }
  }
  return maximumSkewMm
}

function getBusLengthReport({
  input,
  traces,
  bus,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  bus: Bus
}): BusLengthReport {
  const connectionNames = new Set([
    ...bus.connectionNames,
    ...(bus.referenceConnectionNames ?? []),
  ])
  const lengths = [...connectionNames].map((connectionName) =>
    getConnectionLengthReport({ input, traces, bus, connectionName }),
  )
  const complete = lengths.every((member) => member.totalLengthMm !== null)
  const memberLengthsMm = lengths
    .filter((member) => bus.connectionNames.includes(member.name))
    .map((member) => member.totalLengthMm ?? 0)
  const measuredSkewMm = getBusSkewMm(bus, lengths)
  let aboveMinimumLength = true
  if (bus.minLength !== undefined) {
    aboveMinimumLength =
      complete &&
      memberLengthsMm.every((lengthMm) => lengthMm >= bus.minLength! - 1e-7)
  }
  let withinLengthLimit = true
  if (bus.maxLength !== undefined) {
    withinLengthLimit =
      complete &&
      memberLengthsMm.every((lengthMm) => lengthMm <= bus.maxLength! + 1e-7)
  }
  return {
    busId: bus.busId,
    minLengthMm: bus.minLength ?? null,
    aboveMinimumLength,
    maxLengthMm: bus.maxLength ?? null,
    withinLengthLimit,
    toleranceMm: bus.maxLengthSkew ?? null,
    skewMm: measuredSkewMm,
    matched:
      bus.maxLengthSkew !== undefined &&
      measuredSkewMm !== null &&
      measuredSkewMm <= bus.maxLengthSkew + 1e-7,
    lengths,
  }
}

export function busLengthReports(
  input: SimpleRouteJson,
  traces: Trace[],
): BusLengthReport[] {
  return (input.buses ?? []).map((bus) =>
    getBusLengthReport({ input, traces, bus }),
  )
}

/** Existing SRJ skew bounds; omitted bus bounds do not request tuning. */
export function lengthConstraints(
  input: SimpleRouteJson,
): LengthSkewConstraint[] {
  return [
    ...(input.buses ?? [])
      .filter((b) => b.maxLengthSkew !== undefined)
      .map((b) => ({
        names: [
          ...new Set([
            ...b.connectionNames,
            ...(b.referenceConnectionNames ?? []),
          ]),
        ],
        tolerance: b.maxLengthSkew!,
        skewReference: b.skewReference,
        referenceNames: b.referenceConnectionNames,
      })),
    ...(input.differentialPairs ?? []).map((p) => ({
      names: p.connectionNames,
      tolerance: p.lengthTolerance,
    })),
  ]
}

/** Least non-shortening lengths satisfying every overlapping bus/pair bound.
 * Relax difference constraints rather than collapsing connected groups to equality. */
function initialLengthTargets(
  input: SimpleRouteJson,
  traces: Trace[],
): Map<ConnectionName, number> {
  const targets = new Map(
    traces.map((t) => [
      t.connection_name!,
      traceLength(input, t) + fixedRouteLength(input, t.connection_name!),
    ]),
  )
  for (const bus of input.buses ?? []) {
    if (bus.minLength === undefined) continue
    for (const connectionName of bus.connectionNames) {
      const previousLengthMm = targets.get(connectionName)
      if (previousLengthMm === undefined) continue
      targets.set(connectionName, Math.max(previousLengthMm, bus.minLength))
    }
  }
  for (const { names } of lengthConstraints(input)) {
    for (const name of names) {
      if (!targets.has(name)) targets.set(name, fixedRouteLength(input, name))
    }
  }
  return targets
}

export function minimumBalancedLengthTargets({
  input,
  traces,
}: {
  input: SimpleRouteJson
  traces: Trace[]
}): Map<ConnectionName, number> {
  return minimumMeanLengthTargets({
    input,
    targets: initialLengthTargets(input, traces),
    skewConstraints: lengthConstraints(input),
    balanceCorrections: true,
  })
}

export function minimumLengthTargets(
  input: SimpleRouteJson,
  traces: Trace[],
): Map<ConnectionName, number> {
  const targets = initialLengthTargets(input, traces)
  const constraints = lengthConstraints(input)
  if (
    constraints.some(
      (constraint) =>
        constraint.skewReference === "mean" ||
        constraint.skewReference === "references" ||
        constraint.referenceNames?.some(
          (name) =>
            !input.connections.some((connection) => connection.name === name),
        ),
    )
  ) {
    return minimumMeanLengthTargets({
      input,
      targets,
      skewConstraints: constraints,
    })
  }
  const travel = estimatedViaTravel({ input, traces })
  if (travel.size) {
    const preferred = new Map(targets)
    const feasible = balanceLengths({ targets: preferred, constraints, travel })
    const exceedsLimit = input.buses?.some(
      (bus) =>
        bus.maxLength !== undefined &&
        bus.connectionNames.some(
          (name) => (preferred.get(name) ?? 0) > bus.maxLength!,
        ),
    )
    if (feasible && !exceedsLimit) return preferred
  }
  balanceLengths({ targets, constraints })
  return targets
}

// A host without a stackup may count a nominal distance per via. Use that
// model as a second planning window only. Report actual planar lengths as
// before, and never count the barrel twice on boards with copper depths.
function estimatedViaTravel({
  input,
  traces,
}: {
  input: SimpleRouteJson
  traces: Trace[]
}): Map<ConnectionName, number> {
  const travel = new Map<ConnectionName, number>()
  const estimate = input.estimatedViaLength
  if (
    input.layerDepths ||
    !estimate ||
    estimate <= 0 ||
    !Number.isFinite(estimate)
  )
    return travel
  for (const trace of [...(input.traces ?? []), ...traces]) {
    const name = trace.connection_name
    if (!name) continue
    let distance = travel.get(name) ?? 0
    for (const point of trace.route) {
      if (point.route_type === "via") distance += estimate
    }
    travel.set(name, distance)
  }
  // Counting every via on a branched net would include unrelated stubs.
  for (const bus of input.buses ?? []) {
    for (const path of bus.lengthMatchingPaths ?? [])
      travel.delete(path.connectionName)
  }
  return travel
}

function balanceLengths({
  targets,
  constraints,
  travel,
}: {
  targets: Map<ConnectionName, number>
  constraints: LengthSkewConstraint[]
  travel?: ReadonlyMap<ConnectionName, number>
}): boolean {
  for (let pass = 0; pass < targets.size; pass++) {
    let changed = false
    for (const { names, tolerance } of constraints) {
      const offsets = names.every((name) => travel?.has(name))
        ? travel
        : undefined
      let longest = 0
      let longestWithVias = 0
      let shortestTravel = Infinity
      for (const name of names) {
        const length = targets.get(name)!
        shortestTravel = Math.min(shortestTravel, offsets?.get(name) ?? 0)
        longest = Math.max(longest, length)
        longestWithVias = Math.max(
          longestWithVias,
          length + (offsets?.get(name) ?? 0),
        )
      }
      for (const name of names) {
        let floor = longest - tolerance
        const offset = offsets?.get(name) ?? 0
        if (longestWithVias > longest + shortestTravel + 1e-9)
          floor = Math.max(floor, longestWithVias - offset - tolerance)
        if (targets.get(name)! >= floor - 1e-9) continue
        targets.set(name, floor)
        changed = true
      }
    }
    if (!changed) return true
  }
  // A positive cycle means both models cannot hold simultaneously.
  return false
}

export function pairLengthReports(
  input: SimpleRouteJson,
  traces: Trace[],
): BusLengthReport[] {
  return busLengthReports(
    {
      ...input,
      buses: (input.differentialPairs ?? []).map((p, i) => ({
        busId: `pair_${i}`,
        connectionNames: p.connectionNames,
        maxLengthSkew: p.lengthTolerance,
      })),
    },
    traces,
  )
}

/** Remaining carrier budget after immutable copper and generated escapes. */
export function maximumCarrierLength(
  input: SimpleRouteJson,
  name: ConnectionName,
): number {
  let maximum = Infinity
  for (const bus of input.buses ?? []) {
    if (!bus.connectionNames.includes(name)) continue
    maximum = Math.min(maximum, bus.maxLength ?? Infinity)
    if (bus.maxLengthSkew === undefined) continue
    for (const referenceName of bus.referenceConnectionNames ?? []) {
      if (
        input.connections.some(
          (connection) => connection.name === referenceName,
        )
      )
        continue
      let referenceTolerance = bus.maxLengthSkew
      if (bus.skewReference === "mean") referenceTolerance *= 2
      maximum = Math.min(
        maximum,
        fixedRouteLength(input, referenceName) + referenceTolerance,
      )
    }
  }
  if (!Number.isFinite(maximum)) return maximum
  return maximum - fixedRouteLength(input, name)
}

export function assertLengthTargets(
  input: SimpleRouteJson,
  targets: ReadonlyMap<ConnectionName, number>,
): void {
  for (const bus of input.buses ?? [])
    if (
      bus.maxLength !== undefined &&
      bus.connectionNames.some(
        (name) => (targets.get(name) ?? Infinity) > bus.maxLength! + 1e-7,
      )
    )
      throw Error(
        `${bus.busId}: matching would exceed maximum length ${bus.maxLength} mm`,
      )
}
