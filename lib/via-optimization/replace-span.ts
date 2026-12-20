import { distance } from "@tscircuit/math-utils"
import type { Connection, Trace } from "../types"
import type { Copper } from "../vector-scene"
import { JOIN_TOLERANCE_MM } from "./constants"
import { localBounds } from "./local-bounds"
import { solvePlanarSpan } from "./solve-planar-span"
import type { Board, Replacement, RoutePoint, SearchBudget } from "./types"

export function* replaceSpan({
  input,
  trace,
  connection,
  span,
  fixed,
  searchPadding,
  gridStep,
  budget,
}: {
  input: Board
  trace: Trace
  connection: Connection
  span: Replacement
  fixed: Copper[]
  searchPadding?: number
  gridStep?: number
  budget: SearchBudget
}): Generator<void, RoutePoint[] | undefined> {
  const start = trace.route[span.start]
  const end = trace.route[span.end]
  if (
    start?.route_type !== "wire" ||
    end?.route_type !== "wire" ||
    start.width !== end.width
  )
    return undefined
  const removed = trace.route.slice(span.start, span.end + 1)
  // Changing width or removing an intermediate port attachment would change
  // the physical net contract even if the two selected anchors still join.
  if (
    removed.some(
      (point, i) =>
        point.route_type === "wire" &&
        (point.width !== start.width ||
          (i > 0 &&
            i < removed.length - 1 &&
            (point.start_pcb_port_id || point.end_pcb_port_id))),
    )
  )
    return undefined
  const prefix = trace.route.slice(0, span.start + 1)
  const suffix = trace.route.slice(span.end)
  const bounds = localBounds({
    board: input,
    span: removed,
    padding: searchPadding,
  })
  if (!bounds) return undefined

  const retained =
    span.retain === undefined ? undefined : trace.route[span.retain]
  const context = { input, connection, fixed, bounds, gridStep, budget }
  if (retained?.route_type !== "via") {
    const lane = yield* solvePlanarSpan({ ...context, start, end })
    return lane ? [...prefix, ...lane.slice(1, -1), ...suffix] : undefined
  }

  const anchor = {
    route_type: "wire" as const,
    x: retained.x,
    y: retained.y,
  }
  const entry = { ...anchor, layer: retained.from_layer, width: start.width }
  const exit = { ...anchor, layer: retained.to_layer, width: start.width }
  const left = yield* solvePlanarSpan({ ...context, start, end: entry })
  if (!left) return undefined
  const right = yield* solvePlanarSpan({ ...context, start: exit, end })
  if (!right) return undefined
  return [
    ...prefix,
    ...(distance(start, entry) > JOIN_TOLERANCE_MM ? left.slice(1) : []),
    retained,
    ...(distance(exit, end) > JOIN_TOLERANCE_MM ? right.slice(0, -1) : []),
    ...suffix,
  ]
}
