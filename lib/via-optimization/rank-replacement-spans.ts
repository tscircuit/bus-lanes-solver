import { distance } from "@tscircuit/math-utils"
import { spansToReplace } from "./spans-to-replace"
import type { Replacement, RoutePoint } from "./types"

export function rankReplacementSpans(
  route: readonly RoutePoint[],
  {
    maxViasPerSpan,
    minTraceWidth,
  }: { maxViasPerSpan: number; minTraceWidth: number },
): Replacement[] {
  const pathLengths = [0]
  const viaCounts = [0]
  for (let i = 1; i < route.length; i++) {
    pathLengths[i] = pathLengths[i - 1] + distance(route[i - 1], route[i])
    viaCounts[i] = viaCounts[i - 1] + Number(route[i].route_type === "via")
  }
  return spansToReplace(route, maxViasPerSpan)
    .map((span) => {
      const eliminated =
        viaCounts[span.end] -
        viaCounts[span.start] -
        Number(span.retain !== undefined)
      const length = pathLengths[span.end] - pathLengths[span.start]
      // A splice in the middle of a wire has to match its incoming heading.
      // Prefer terminal/via anchors and one planar solve over two around
      // a retained via. Break ties by transitions saved, then by length.
      const joins =
        Number(route[span.start - 1]?.route_type === "wire") +
        Number(route[span.end + 1]?.route_type === "wire")
      return {
        span,
        joins,
        eliminated,
        retainsVia: Number(span.retain !== undefined),
        priority: eliminated / Math.max(length, minTraceWidth),
      }
    })
    .sort(
      (a, b) =>
        a.joins - b.joins ||
        a.retainsVia - b.retainsVia ||
        b.eliminated - a.eliminated ||
        b.priority - a.priority,
    )
    .map(({ span }) => span)
}
