import type { Replacement, RoutePoint } from "./types"

export function spansToReplace(
  route: readonly RoutePoint[],
  maxVias: number,
): Replacement[] {
  const offsets = route.flatMap((point, index) =>
    point.route_type === "via" ? [index] : [],
  )
  const spans: Replacement[] = []
  // A longer detour can traverse an obstacle that makes each individual
  // return to the original layer necessary. Try those spans before local cuts.
  for (let count = Math.min(maxVias, offsets.length); count >= 2; count--) {
    for (let offset = 0; offset + count <= offsets.length; offset++) {
      const before = offsets[offset] - 1
      const after = offsets[offset + count - 1] + 1
      const outerStart = (offsets[offset - 1] ?? -1) + 1
      const outerEnd = (offsets[offset + count] ?? route.length) - 1
      if (outerStart > before || outerEnd < after) continue
      const anchors = [
        [outerStart, outerEnd],
        [before, after],
        [
          Math.floor((before + outerStart) / 2),
          Math.ceil((after + outerEnd) / 2),
        ],
      ] as const
      const seen = new Set<string>()
      for (const [start, end] of anchors) {
        const key = `${start}:${end}`
        if (seen.has(key)) continue
        seen.add(key)
        if (count % 2 === 0) {
          spans.push({ start, end })
        } else {
          // Between different endpoint layers at least one transition remains
          // necessary. Keep an already drilled site with the right direction.
          for (let index = offset; index < offset + count; index += 2) {
            spans.push({ start, end, retain: offsets[index] })
          }
        }
      }
    }
  }
  return spans
}
