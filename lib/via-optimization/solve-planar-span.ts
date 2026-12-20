import { distance } from "@tscircuit/math-utils"
import { chamferOrdinaryCorners } from "../chamfer-ordinary-corners"
import { nativeSignalGeometryIsValid } from "../native-signal-geometry"
import type { Connection, Trace, Wire } from "../types"
import { type Copper, VectorScene } from "../vector-scene"
import { getShortestVisibleConnector } from "../vector-visibility"
import { JOIN_TOLERANCE_MM } from "./constants"
import { searchGridDetour } from "./search-grid-detour"
import type { Board, SearchBudget } from "./types"

export function* solvePlanarSpan({
  input,
  connection,
  start,
  end,
  fixed,
  bounds,
  gridStep,
  budget,
}: {
  input: Board
  connection: Connection
  start: Wire
  end: Wire
  fixed: Copper[]
  bounds: Board["bounds"]
  gridStep?: number
  budget: SearchBudget
}): Generator<void, Wire[] | undefined> {
  if (
    start.layer !== end.layer ||
    input.allowedLayers?.includes(start.layer) === false
  ) {
    return undefined
  }
  if (distance(start, end) <= JOIN_TOLERANCE_MM) return [start, end]
  const terminals = [start, end].map(({ x, y, layer }) => ({ x, y, layer }))
  const local = { ...input, bounds }
  const scene = new VectorScene(
    local,
    { ...connection, pointsToConnect: terminals },
    start.width,
    fixed,
  )
  const direct = getShortestVisibleConnector({ scene, start, end })
  const points =
    direct ?? (yield* searchGridDetour({ scene, start, end, gridStep, budget }))
  if (!points) return undefined
  const route = points.map(
    ({ x, y }): Wire => ({
      route_type: "wire",
      width: start.width,
      layer: start.layer,
      x,
      y,
    }),
  )
  if (direct) return route

  const trace: Trace = {
    route,
    connection_name: connection.name,
    type: "pcb_trace",
    pcb_trace_id: connection.name,
  }
  if (nativeSignalGeometryIsValid(trace)) return route
  return chamferOrdinaryCorners(local, [trace], scene.copper)[0].route as Wire[]
}
