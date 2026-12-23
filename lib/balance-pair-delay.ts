import { applyToPoint, compose, rotate, translate } from "transformation-matrix"
import { measureSignalPath, type PropagationDelay } from "./measure-signal-path"
import { CopperIndex } from "./copper-index"
import {
  VectorScene,
  fixedCopper,
  clearanceToCopper,
  type Copper,
} from "./vector-scene"
import { distance } from "./geometry"
import type {
  Trace,
  Wire,
  Terminal,
  Point,
  ConnectionName,
  SimpleRouteJson,
} from "./types"

export interface DelayPath {
  connectionName: ConnectionName
  from: Terminal
  to: Terminal
}
export interface DelayPair {
  signals: [DelayPath, DelayPath]
  tolerancePs: number
  /** Preferred length mismatch in mm when correcting a delay violation. */
  lengthTolerance?: number
}
interface Span {
  trace: Trace
  index: number
  a: Wire
  b: Wire
  length: number
}

function spansOf(traces: Trace[]): Span[] {
  const spans: Span[] = []
  for (const trace of traces) {
    for (const [index, a] of trace.route.entries()) {
      const b = trace.route[index + 1]
      if (
        a.route_type !== "wire" ||
        b?.route_type !== "wire" ||
        a.layer !== b.layer
      )
        continue
      const length = distance(a, b)
      if (length > 4 * a.width) spans.push({ trace, index, a, b, length })
    }
  }
  return spans.sort((a, b) => b.length - a.length)
}

function foldBank({
  span,
  start,
  sign,
  folds,
  corner,
  straight,
  pitch,
}: {
  span: Span
  start: number
  sign: number
  folds: number
  corner: number
  straight: number
  pitch: number
}): Wire[] {
  const { a, b } = span
  // Local +x runs from the start of the span towards its end.
  const foldToBoardTransform = compose(
    translate(a.x, a.y),
    rotate(Math.atan2(b.y - a.y, b.x - a.x)),
  )
  const flat = pitch
  const period = 4 * corner + flat + pitch
  const height = 2 * corner + straight
  const fold: Point[] = []
  for (let j = 0; j < folds; j++) {
    let x = start + j * period
    fold.push({ x, y: 0 })
    if (straight > 1e-7)
      fold.push(
        { x: x + corner, y: sign * corner },
        { x: x + corner, y: sign * (corner + straight) },
      )
    fold.push(
      { x: x + 2 * corner, y: sign * height },
      { x: x + 2 * corner + flat, y: sign * height },
    )
    x += flat + 4 * corner
    if (straight > 1e-7)
      fold.push(
        { x: x - corner, y: sign * (corner + straight) },
        { x: x - corner, y: sign * corner },
      )
    fold.push({ x, y: 0 })
  }
  return fold.map((point) => ({
    ...a,
    ...applyToPoint(foldToBoardTransform, point),
  }))
}

// Use a short 45-degree entry and exit on each fold. Solve for the
// perpendicular run from the actual diagonal travel, in board millimetres.
function* banks({
  span,
  extra,
  space,
}: {
  span: Span
  extra: number
  space: number
}): Generator<Wire[]> {
  const { a, length } = span
  const pitch = a.width + space
  const shoulder = a.width / 2
  for (let folds = 1; folds * pitch < length; folds++) {
    const gain = extra / folds
    const corner = Math.min(pitch / 2, gain / (4 * (Math.SQRT2 - 1)))
    const straight = Math.max(0, gain / 2 - 2 * corner * (Math.SQRT2 - 1))
    if (straight > 0 && straight < a.width / 2 && folds > 1) continue
    const flat = pitch
    const period = 4 * corner + flat + pitch
    const left = length - (folds * period - pitch) - 2 * shoulder
    if (left < 0) break
    const samples = Math.ceil(left / shoulder)
    for (let s = 0; s <= samples; s++)
      for (const sign of [-1, 1]) {
        // Start at the centre, alternating sides to keep the end runs long.
        const offset = (s % 2 ? 1 : -1) * Math.ceil(s / 2)
        const start =
          shoulder +
          (left * (Math.floor(samples / 2) + offset)) / Math.max(1, samples)
        yield foldBank({ span, start, sign, folds, corner, straight, pitch })
      }
  }
}

interface RoutingSpace {
  index: CopperIndex
  edge: VectorScene
  margin: number
  space: number
}

function canInsert({
  space,
  span,
  bank,
}: {
  space: RoutingSpace
  span: Span
  bank: Wire[]
}): boolean {
  const radius = span.a.width / 2
  const keepout = space.margin + radius
  for (let i = 1; i < bank.length; i++) {
    const p = bank[i - 1]
    const q = bank[i]
    if (!space.edge.boardEdgeIsClear(p, q)) return false
    const blocked = space.index.some(
      {
        minX: Math.min(p.x, q.x) - keepout,
        maxX: Math.max(p.x, q.x) + keepout,
        minY: Math.min(p.y, q.y) - keepout,
        maxY: Math.max(p.y, q.y) + keepout,
      },
      (c) => {
        if (c.layer !== p.layer) return false
        // Ignore only the original span, not adjacent folds or same-net vias.
        if (c.a === span.a && c.b === span.b) return false
        const wire =
          "route_type" in c.a &&
          c.a.route_type === "wire" &&
          "route_type" in c.b &&
          c.b.route_type === "wire"
        const clearance = wire ? space.space : space.margin
        return clearanceToCopper(p, q, c) < clearance + radius - 1e-8
      },
    )
    if (blocked) return false
  }
  return true
}

interface DelayContext {
  input: SimpleRouteJson
  traces: Trace[]
  delay: PropagationDelay
}

function measurePath(
  signal: DelayPath,
  context: {
    input: SimpleRouteJson
    traces: Trace[]
    delay?: PropagationDelay
  },
): number {
  const value = measureSignalPath({ ...context, ...signal })
  if (value === null)
    throw Error("Missing timing path on " + signal.connectionName)
  return value
}

interface Adjustment {
  signal: DelayPath
  current: number
  target: number
  tolerance: number
  context: DelayContext
  length?: { target: number; tolerance: number }
}

function extendSpan({
  span,
  space,
  adjustment,
  extra,
}: {
  span: Span
  space: RoutingSpace
  adjustment: Adjustment
  extra: number
}): number | undefined {
  const { trace, index } = span
  const { signal, current, target, tolerance, context } = adjustment
  for (const bank of banks({ span, extra, space: space.space })) {
    if (!canInsert({ space, span, bank })) continue
    const original = trace.route
    trace.route = [
      ...original.slice(0, index + 1),
      ...bank,
      ...original.slice(index + 1),
    ]
    // A legal fold on a branch may add nothing to the actual timing path.
    const next = measurePath(signal, context)
    if (next <= target + tolerance && next > current + 1e-6) return next
    trace.route = original
    return
  }
}

// Express both tolerances in millimetres on the candidate layer. When
// their intervals overlap, equalize the fractions of the two budgets used.
function jointAdjustments(
  spans: Span[],
  adjustment: Adjustment,
): {
  span: Span
  extra: number
  error: number
}[] {
  const { signal, length, context, target, current, tolerance } = adjustment
  if (!length) return []
  const { input, traces, delay } = context
  const gap = length.target - measurePath(signal, { input, traces })
  const candidates = []
  for (const span of spans) {
    const rate = delay.psPerMm[span.a.layer]
    const ideal = (target - current) / rate
    const allowance = tolerance / rate
    const error = (gap - ideal) / (allowance + length.tolerance)
    const extra = ideal + error * allowance
    if (Math.abs(error) <= 1 && extra > 0)
      candidates.push({ span, extra, error: Math.abs(error) })
  }
  return candidates.sort((a, b) => a.error - b.error)
}

function extendPath({
  spans,
  space,
  adjustment,
}: {
  spans: Span[]
  space: RoutingSpace
  adjustment: Adjustment
}): number | undefined {
  const { current, target, context } = adjustment
  for (const { span, extra } of jointAdjustments(spans, adjustment)) {
    const result = extendSpan({ span, space, adjustment, extra })
    if (result !== undefined) return result
  }
  // Fit the entire adjustment first. When blocked, distribute it over
  // several spans. Stop subdividing once below the requested resolution.
  const remaining = target - current
  const resolution = Math.max(1e-6, adjustment.tolerance / 4)
  for (let gain = remaining; gain >= resolution; gain /= 2) {
    const steps = gain === remaining ? [gain, gain * 0.75] : [gain]
    for (const step of steps) {
      for (const span of spans) {
        const extra = step / context.delay.psPerMm[span.a.layer]
        const result = extendSpan({ span, space, adjustment, extra })
        if (result !== undefined) return result
      }
    }
  }
}

function routedCopper(input: SimpleRouteJson, traces: Trace[]): Copper[] {
  // Include every touched layer of through vias, including unused stubs.
  return fixedCopper({ ...input, obstacles: [], traces })
}

function balanceSignal({
  obstacles,
  adjustment,
}: {
  obstacles: Copper[]
  adjustment: Adjustment
}): void {
  const { signal, target, tolerance, context } = adjustment
  const { input, traces } = context
  const connection = input.connections.find(
    (c) => c.name === signal.connectionName,
  )
  if (!connection) throw Error("Missing pair connection")
  const members = traces.filter(
    (t) => t.connection_name === signal.connectionName,
  )
  const others = traces.filter(
    (t) => t.connection_name !== signal.connectionName,
  )
  const staticCopper = [...obstacles, ...routedCopper(input, others)]
  if (members.some((trace) => trace.coupledSection))
    throw Error("Delay tuning requires independent tracks")
  const margin = Math.max(
    input.minViaEdgeToPadEdgeClearance ?? 0,
    input.minTraceToPadEdgeClearance ?? 0,
    input.defaultObstacleMargin ?? 0,
  )
  const edge = new VectorScene(
    input,
    connection,
    connection.nominalTraceWidth ?? input.minTraceWidth,
    [],
  )
  while (target - adjustment.current > tolerance) {
    const index = new CopperIndex([
      ...staticCopper,
      ...routedCopper(input, members),
    ])
    const space = {
      index,
      edge,
      margin,
      space: input.defaultObstacleMargin ?? margin,
    }
    const next = extendPath({ spans: spansOf(members), space, adjustment })
    if (next === undefined) break
    adjustment.current = next
  }
}

/** Tune in picoseconds on the final routed graph. Inputs remain immutable.
 * For independent tracks with explicit endpoints. Do not unfold a coupled carrier. */
export function balancePairDelay({
  input,
  traces,
  delay,
  pairs,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  delay: PropagationDelay
  pairs: DelayPair[]
}): Trace[] {
  const output = traces.map((t) => ({ ...t, route: t.route.slice() }))
  const obstacles = fixedCopper(input)
  const context = { input, traces: output, delay }
  const claimed = new Set<ConnectionName>()
  for (const { signals, tolerancePs, lengthTolerance } of pairs) {
    for (const { connectionName } of signals) {
      if (claimed.has(connectionName))
        throw Error("Repeated delay path on " + connectionName)
      claimed.add(connectionName)
    }
    if (!Number.isFinite(tolerancePs) || tolerancePs <= 0)
      throw Error("A positive delay tolerance is required")
    if (
      lengthTolerance !== undefined &&
      (!Number.isFinite(lengthTolerance) || lengthTolerance <= 0)
    )
      throw Error("A positive length tolerance is required")
    const [aPs, bPs] = signals.map((signal) => measurePath(signal, context))
    if (Math.abs(aPs - bPs) <= tolerancePs) continue
    const signal = aPs < bPs ? signals[0] : signals[1]
    const adjustment: Adjustment = {
      signal,
      current: Math.min(aPs, bPs),
      target: Math.max(aPs, bPs),
      tolerance: tolerancePs,
      context,
    }
    if (lengthTolerance !== undefined) {
      const reference = aPs < bPs ? signals[1] : signals[0]
      adjustment.length = {
        target: measurePath(reference, { input, traces: output }),
        tolerance: lengthTolerance,
      }
    }
    balanceSignal({ obstacles, adjustment })
    const [firstPs, secondPs] = signals.map((signal) =>
      measurePath(signal, context),
    )
    if (Math.abs(firstPs - secondPs) > tolerancePs)
      throw Error(
        "Insufficient room for delay tuning on " + signal.connectionName,
      )
  }
  return output
}
