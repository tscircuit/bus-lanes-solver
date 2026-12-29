import { traceLength } from "./trace-length"
import type { ConnectionName, SimpleRouteJson, Trace } from "./types"

/** Shorten a balanced pair toward the tightest matching group. Stop before
 * the error to any other member could grow, including overlapping groups. */
function commonExcess({
  input,
  full,
  names,
}: {
  input: SimpleRouteJson
  full: Trace[]
  names: ConnectionName[]
}): number {
  const lengths = new Map(
    full.map((t) => [t.connection_name, traceLength(input, t)]),
  )
  const current = lengths.get(names[0])
  if (
    current === undefined ||
    Math.abs(current - (lengths.get(names[1]) ?? Infinity)) > 1e-7
  )
    return 0
  let tolerance = Infinity
  let target = 0
  let minimum = 0
  for (const bus of input.buses ?? []) {
    if (
      bus.maxLengthSkew === undefined ||
      !names.some((n) => bus.connectionNames.includes(n))
    )
      continue
    if (bus.lengthMatchingPaths?.length || bus.referenceConnectionNames?.length)
      return 0
    const others = bus.connectionNames.filter((n) => !names.includes(n))
    if (!others.length) continue
    const values = others.map((n) => lengths.get(n) ?? Infinity)
    const longest = Math.max(...values)
    if (longest >= current) return 0
    minimum = Math.max(minimum, 2 * longest - current)
    if (bus.maxLengthSkew > tolerance) continue
    const center = (longest + Math.min(...values)) / 2
    if (bus.maxLengthSkew < tolerance) target = center
    else target = Math.max(target, center)
    tolerance = bus.maxLengthSkew
  }
  if (!Number.isFinite(tolerance)) return 0
  return current - Math.max(target, minimum)
}

type Axis = "x" | "y"

interface Fold {
  start: number
  end: number
  direction: number
}

/** Only translate a whole bend between opposing straight arms. Keeping
 * the original samples together preserves the bend radius on both rails. */
function findFold(trace: Trace, axis: Axis, amount: number): Fold | null {
  if (!trace.coupledSection) return null
  const [first, last] = trace.coupledSection
  const cross = axis === "x" ? "y" : "x"
  const curved = new Set(trace.curvedSegments)
  let start = -1
  let direction = 0
  for (let i = first + 1; i <= last; i++) {
    if (curved.has(i)) continue
    const a = trace.route[i - 1],
      b = trace.route[i]
    const delta = b[axis] - a[axis]
    if (
      Math.abs(a[cross] - b[cross]) > 1e-8 ||
      Math.abs(delta) <= amount + 1e-8
    )
      continue
    if (direction === -Math.sign(delta)) return { start, end: i, direction }
    start = i
    direction = Math.sign(delta)
  }
  return null
}

export function* trimPairedDetour({
  input,
  full,
  rails,
}: {
  input: SimpleRouteJson
  full: Trace[]
  rails: Trace[]
}): Generator<Trace[]> {
  const names = rails.map((t) => t.connection_name!)
  const amount = commonExcess({ input, full, names }) / 2
  if (amount < 1e-7) return
  for (const axis of ["x", "y"] as const) {
    const folds = rails.map((t) => findFold(t, axis, amount))
    const [a, b] = folds
    if (!a || !b || a.direction !== b.direction) continue
    yield rails.map((trace, i) => {
      const { start, end, direction } = folds[i]!
      const route = trace.route.map((point, index) => {
        if (index < start || index >= end) return point
        return { ...point, [axis]: point[axis] - direction * amount }
      })
      return { ...trace, route }
    })
  }
}
