import { distance } from "./geometry"
import type { Trace, Wire } from "./types"

/** Include collinear approach copper that already continues the paired trunk.
 * Only redundant vertices/section boundaries change; copper does not move. */
export function extendCoupledSectionEnds(traces: Trace[]): Trace[] {
  if (traces.length !== 2) return traces
  const firstSection = traces[0]?.coupledSection
  const secondSection = traces[1]?.coupledSection
  if (!firstSection || !secondSection) return traces
  const ends = [firstSection[1], secondSection[1]]
  const endWires: Wire[] = []
  const directions: { x: number; y: number }[] = []
  for (let i = 0; i < 2; i++) {
    const trace = traces[i]
    const endIndex = ends[i]
    if (!trace || endIndex === undefined || endIndex < 1) return traces
    const prevPoint = trace.route[endIndex - 1]
    const endPoint = trace.route[endIndex]
    if (
      !prevPoint ||
      !endPoint ||
      prevPoint.route_type !== "wire" ||
      endPoint.route_type !== "wire"
    )
      return traces
    const segLength = distance(prevPoint, endPoint)
    if (segLength <= 1e-8) return traces
    endWires.push(endPoint)
    directions.push({
      x: (endPoint.x - prevPoint.x) / segLength,
      y: (endPoint.y - prevPoint.y) / segLength,
    })
  }
  const firstDir = directions[0]
  const secondDir = directions[1]
  if (!firstDir || !secondDir || distance(firstDir, secondDir) > 1e-7)
    return traces
  const spans = traces.map((t, i) => {
    const origin = endWires[i]
    const endIndex = ends[i]
    if (!origin || endIndex === undefined) return 0
    let span = 0
    for (let k = endIndex + 1; k < t.route.length; k++) {
      const step = t.route[k]
      if (
        !step ||
        step.route_type !== "wire" ||
        step.layer !== origin.layer ||
        Math.abs(step.width - origin.width) > 1e-8 ||
        t.curvedSegments?.includes(k)
      )
        break
      const dx = step.x - origin.x
      const dy = step.y - origin.y
      const along = dx * firstDir.x + dy * firstDir.y
      if (Math.abs(dx * firstDir.y - dy * firstDir.x) > 1e-8 || along < span)
        break
      span = along
    }
    return span
  })
  const advance = Math.min(...spans)
  if (advance < 1e-8) return traces
  return traces.map((t, i) => {
    const origin = endWires[i]
    const endIndex = ends[i]
    if (!origin || endIndex === undefined) return t
    const endpoint: Wire = {
      ...origin,
      x: origin.x + firstDir.x * advance,
      y: origin.y + firstDir.y * advance,
    }
    let tail = endIndex + 1
    while (tail < t.route.length) {
      const step = t.route[tail]
      if (
        !step ||
        step.route_type !== "wire" ||
        step.layer !== origin.layer ||
        Math.abs(step.width - origin.width) > 1e-8 ||
        t.curvedSegments?.includes(tail)
      )
        break
      const dx = step.x - origin.x
      const dy = step.y - origin.y
      if (
        Math.abs(dx * firstDir.y - dy * firstDir.x) > 1e-8 ||
        dx * firstDir.x + dy * firstDir.y > advance + 1e-8
      )
        break
      tail++
    }
    return {
      ...t,
      curvedSegments: t.curvedSegments
        ?.filter((n) => n <= endIndex || n >= tail)
        .map((n) => (n >= tail ? n - (tail - endIndex - 1) : n)),
      route: [...t.route.slice(0, endIndex), endpoint, ...t.route.slice(tail)],
    }
  })
}
