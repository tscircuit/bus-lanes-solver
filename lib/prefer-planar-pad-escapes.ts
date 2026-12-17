import { signalLayers } from "./flexible-signal-state"
import { length } from "./geometry"
import { isUnroutedComponentPad } from "./is-unrouted-component-pad"
import { signalWidth } from "./repair-bus-dogbones"
import { maximumCarrierLength } from "./route-lengths"
import { surfaceBridgeEligible } from "./route-surface-bridge"
import type { ConnectionName, SimpleRouteJson, Terminal } from "./types"
import { type Copper, fixedCopper, VectorScene } from "./vector-scene"
import { getShortestVisibleConnector } from "./vector-visibility"

/** Give an idle pad layer one lane before allocating dogbones. The visibility
 * check sees fixed copper only, so several independent choices on the same
 * layer could compete for the same tuning space. Prefer the shortest span. */
export function preferPlanarPadEscapes(
  input: SimpleRouteJson,
  targets: Map<ConnectionName, Terminal["layer"]>,
) {
  const occupied = new Set(targets.values())
  // Earlier stages have already claimed space outside this allocation.
  for (const trace of input.traces ?? [])
    for (const point of trace.route)
      if (point.route_type === "wire") occupied.add(point.layer)
  const pairs = new Set(
    input.differentialPairs?.flatMap((p) => p.connectionNames),
  )
  const protectedNames = new Set(pairs)
  for (const bus of input.buses ?? []) {
    // Keep data lanes with their strobe. A timing-only reference to a
    // clock pair does not put that pair in the same carrier allocation.
    if (
      bus.preferredLayer ||
      bus.preferredLayers?.length ||
      (bus.allowedLayers && bus.connectionNames.some((name) => pairs.has(name)))
    )
      for (const name of bus.connectionNames) protectedNames.add(name)
  }
  const best = new Map<
    Terminal["layer"],
    { name: ConnectionName; length: number }
  >()
  let copper: Copper[] | undefined
  for (const connection of input.connections) {
    const [start, end] = connection.pointsToConnect
    if (
      connection.pointsToConnect.length !== 2 ||
      start.layer !== end.layer ||
      start.layers ||
      end.layers ||
      occupied.has(start.layer) ||
      protectedNames.has(connection.name) ||
      surfaceBridgeEligible(input, connection) ||
      !signalLayers(input, connection).includes(start.layer) ||
      !isUnroutedComponentPad(input, connection, start) ||
      !isUnroutedComponentPad(input, connection, end)
    )
      continue

    copper ??= fixedCopper(input)
    const path = getShortestVisibleConnector({
      scene: new VectorScene(
        input,
        connection,
        signalWidth(input, connection),
        copper,
      ),
      start,
      end,
      maxLength: maximumCarrierLength(input, connection.name),
    })
    if (!path) continue
    const span = length(path)
    const current = best.get(start.layer)
    if (!current || span < current.length)
      best.set(start.layer, { name: connection.name, length: span })
  }
  for (const [layer, { name }] of best) targets.set(name, layer)
}
