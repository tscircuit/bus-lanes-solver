import { signalLayers, signalTrace } from "./flexible-signal-state"
import { GridVisibilitySearch, routingBounds } from "./grid-visibility"
import { signalWidth } from "./repair-bus-dogbones"
import {
  surfaceBridgeGridStep,
  type SurfaceBridgeRoute,
} from "./route-surface-bridge"
import type { Connection, SimpleRouteJson } from "./types"
import { fixedCopper, VectorScene } from "./vector-scene"
import { getShortestVisibleConnector } from "./vector-visibility"

/** Try to remove a layer change while every other route stays fixed. */
export function* routeOnPadLayer({
  input,
  connection,
  maxLength,
}: {
  input: SimpleRouteJson
  connection: Connection
  maxLength: number
}): Generator<void, SurfaceBridgeRoute | null> {
  if (connection.pointsToConnect.length !== 2) return null
  const [start, end] = connection.pointsToConnect
  if (start.layer !== end.layer) return null
  if (!signalLayers(input, connection).includes(start.layer)) return null

  const scene = new VectorScene(
    input,
    connection,
    signalWidth(input, connection),
    fixedCopper(input),
  )
  const direct = getShortestVisibleConnector({ scene, start, end, maxLength })
  if (direct) {
    return {
      carrier: signalTrace(input, connection, direct, start.layer),
      escapes: [],
    }
  }
  const requested = input.minTraceWidth / 4
  const bounds = routingBounds(scene, requested)
  const step = surfaceBridgeGridStep(
    bounds.maxX - bounds.minX,
    bounds.maxY - bounds.minY,
    requested,
    4_000_000,
  )
  const search = new GridVisibilitySearch(scene, start, end, [], 0, undefined, {
    checkReachability: true,
    step,
    bounds,
    maxLength,
  })
  try {
    let steps = 0
    while (!search.solved && !search.failed && steps++ < 3000) {
      search.step()
      yield
    }
    if (!search.solved) return null
    return {
      carrier: signalTrace(input, connection, search.result, start.layer),
      escapes: [],
    }
  } finally {
    search.cancel()
  }
}
