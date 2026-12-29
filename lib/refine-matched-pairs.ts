import { validateSurfaceTiming } from "./finish-surface-timing"
import { exteriorPairSpacingReports } from "./exterior-pair-spacing"
import {
  joinedSignalTraces,
  type FlexibleSignalState,
} from "./flexible-signal-state"
import { length } from "./geometry"
import { octileDistance } from "./negotiate-surface-channels"
import { pairCouplingReports } from "./pair-coupling"
import { remapCurvedSegments } from "./remap-curved-segments"
import { routeAnglesAreConventional } from "./route-angle-validation"
import { surfaceBridgeSelfShorts } from "./route-surface-bridge"
import { trimPairedDetour } from "./trim-paired-detour"
import { traceLength } from "./trace-length"
import type { Point, SolverOptions, Trace, Wire } from "./types"

interface Approach {
  trace: Trace
  start: Wire
  end: Wire
  fixedLength: number
  prefix: boolean
}

function approach(
  trace: Trace,
  total: number,
  prefix: boolean,
): Approach | null {
  if (!trace.coupledSection) return null
  const [first, last] = trace.coupledSection
  const tail = prefix
    ? trace.route.slice(0, first + 1).reverse()
    : trace.route.slice(last)
  if (tail.length < 2) return null
  const start = tail[0],
    end = tail.at(-1)!
  if (start.route_type !== "wire" || end.route_type !== "wire") return null
  if (
    tail.some(
      (p) =>
        p.route_type !== "wire" ||
        p.layer !== start.layer ||
        p.width !== start.width,
    )
  )
    return null
  if (trace.curvedSegments?.some((i) => (prefix ? i <= first : i > last)))
    return null
  return { trace, start, end, fixedLength: total - length(tail), prefix }
}

function replaceLead(lead: Approach, points: Point[]): Trace {
  const { trace, start, prefix } = lead
  const [first, last] = trace.coupledSection!
  const wires = points.map((p) => ({ ...start, x: p.x, y: p.y }))
  const route = prefix
    ? [lead.end, ...wires.reverse(), ...trace.route.slice(first)]
    : [...trace.route.slice(0, last + 1), ...wires, lead.end]
  const offset = prefix ? route.length - trace.route.length : 0
  return {
    ...trace,
    route,
    curvedSegments: remapCurvedSegments(trace, route),
    coupledSection: [first + offset, last + offset],
  }
}

/** Replacing two equal legs with their diagonal saves (2 - sqrt(2)) times
 * the leg length. Size the bevel to remove skew without adding a serpentine. */
function* bevels(lead: Approach, target: number): Generator<Trace> {
  const { start: a, end: b, fixedLength } = lead
  const dx = b.x - a.x,
    dy = b.y - a.y
  const cut =
    (Math.abs(dx) + Math.abs(dy) + fixedLength - target) / (2 - Math.SQRT2)
  if (cut <= 0 || cut >= Math.min(Math.abs(dx), Math.abs(dy))) return
  const x = Math.sign(dx) * cut,
    y = Math.sign(dy) * cut
  yield replaceLead(lead, [
    { x: a.x, y: b.y - y },
    { x: a.x + x, y: b.y },
  ])
  yield replaceLead(lead, [
    { x: b.x - x, y: a.y },
    { x: b.x, y: a.y + y },
  ])
}

/** A lateral shift of two parallel leads adds twice the diagonal excess
 * on the side that must come back. The other side continues toward its pad.
 * Work in a local frame with positive Y pointing toward the terminals. */
function parallelLeads(leads: Approach[], gap: number): Trace[] | null {
  const [a, b] = leads
  const sideways = Math.abs(a.end.x - a.start.x) > Math.abs(a.end.y - a.start.y)
  const sign = sideways
    ? Math.sign(a.end.x - a.start.x)
    : Math.sign(a.end.y - a.start.y)
  const local = ({ x, y }: Point): Point =>
    sideways ? { x: y, y: sign * x } : { x, y: sign * y }
  const world = (x: number, y: number): Point =>
    sideways ? { x: sign * y, y: x } : { x, y: sign * y }
  const [left, right] = leads.map((l) => local(l.start))
  const ends = leads.map((l) => local(l.end))
  const pitch = gap + (a.start.width + b.start.width) / 2
  const separation = Math.abs(left.x - right.x)
  if (separation < pitch - 1e-8 || separation > Math.SQRT2 * pitch) return null
  const side = Math.sign(right.x - left.x)
  const delta = ends[0].x - left.x
  if (delta * side >= 0) return null
  const lengths = leads.map(
    (l) => l.fixedLength + octileDistance(l.start, l.end),
  )
  const shift = (lengths[1] - lengths[0]) / (2 * (Math.SQRT2 - 1))
  if (shift <= 0) return null
  const x = left.x + side * shift
  const y = Math.max(left.y, right.y) + Math.max(a.start.width, b.start.width)
  const result: Trace[] = []
  for (const [index, lead] of leads.entries()) {
    const start = local(lead.start),
      end = ends[index]
    const lane = x + side * index * pitch
    const turn = y + (index === 0 ? Math.SQRT2 * pitch - separation : 0)
    const enter = turn + Math.abs(lane - start.x)
    const leave = end.y - Math.abs(end.x - lane)
    if (leave <= enter || side * (lane - start.x) <= 0) return null
    if (index === 1 && side * (end.x - lane) <= 0) return null
    result.push(
      replaceLead(lead, [
        world(start.x, turn),
        world(lane, enter),
        world(lane, leave),
      ]),
    )
  }
  return result
}

function* candidates(
  traces: Trace[],
  totals: number[],
  gap: number,
): Generator<Trace[]> {
  for (const prefix of [true, false]) {
    const a = approach(traces[0], totals[0], prefix)
    const b = approach(traces[1], totals[1], prefix)
    if (a && b) {
      const parallel = parallelLeads([a, b], gap) ?? parallelLeads([b, a], gap)
      if (parallel) yield parallel
    }
    for (const lead of [a, b]) {
      if (!lead) continue
      const target = lead === a ? totals[1] : totals[0]
      for (const trace of bevels(lead, target)) yield [trace]
    }
  }
}

/** Only accept matched solver-owned rails if timing and coupling survive
 * and neither conductor gains uncoupled length. */
export function* refineMatchedPairs({
  state,
  options,
  pass,
}: {
  state: FlexibleSignalState
  options: SolverOptions
  pass: "balance" | "trim"
}): Generator<void, FlexibleSignalState> {
  const { native, pending } = state
  for (const pair of native.differentialPairs ?? []) {
    if (pair.traceGap === undefined) continue
    const names = pair.connectionNames
    const rails = state.retained.filter((t) =>
      names.includes(t.connection_name!),
    )
    if (rails.length !== 2) continue
    const full = joinedSignalTraces(state)
    const totals = rails.map((t) =>
      traceLength(
        native,
        full.find((q) => q.connection_name === t.connection_name)!,
      ),
    )
    if (pass === "balance" && Math.abs(totals[0] - totals[1]) < 1e-7) continue
    const proposals =
      pass === "balance"
        ? candidates(rails, totals, pair.traceGap)
        : trimPairedDetour({ input: native, full, rails })
    const input = { ...pending, differentialPairs: [pair] }
    const before = pairCouplingReports(input, rails)[0]
    for (const changes of proposals) {
      const retained = state.retained.map(
        (t) =>
          changes.find((q) => q.connection_name === t.connection_name) ?? t,
      )
      const candidate = { ...state, retained }
      const joined = joinedSignalTraces(candidate).filter((t) =>
        names.includes(t.connection_name!),
      )
      if (
        Math.abs(
          traceLength(native, joined[0]) - traceLength(native, joined[1]),
        ) > 1e-7
      )
        continue
      if (!routeAnglesAreConventional(joined)) continue
      if (
        joined.some((t) =>
          surfaceBridgeSelfShorts(
            native,
            native.connections.find((c) => c.name === t.connection_name)!,
            t,
          ),
        )
      )
        continue
      const after = pairCouplingReports(input, retained)[0]
      if (
        !after.matched ||
        after.conductors.some(
          (rail, i) =>
            rail.uncoupledLengthMm >
            before.conductors[i].uncoupledLengthMm + 1e-7,
        )
      )
        continue
      if (!exteriorPairSpacingReports(input, retained)[0].matched) continue
      const valid = yield* validateSurfaceTiming({
        input: pending,
        traces: [...retained, ...state.traces],
        options,
      })
      if (!valid) continue
      state = candidate
      break
    }
  }
  return state
}
