import { distance } from "./geometry"
import type { Connection, ConnectionName, SimpleRouteJson } from "./types"

/** Pair corresponding ends of undirected signals in board-world mm
 * (+X right, +Y up). Only the private routing view changes; terminal identities,
 * physical positions and supplied copper remain unchanged. */
export function alignDifferentialPairTerminals({
  input,
}: {
  input: SimpleRouteJson
}): SimpleRouteJson {
  const connectionsByName = new Map<ConnectionName, Connection>(
    input.connections.map((connection) => [connection.name, connection]),
  )
  let changed = false
  for (const pair of input.differentialPairs ?? []) {
    const positiveConnection = connectionsByName.get(pair.connectionNames[0])
    const negativeConnection = connectionsByName.get(pair.connectionNames[1])
    if (
      positiveConnection?.pointsToConnect.length !== 2 ||
      negativeConnection?.pointsToConnect.length !== 2
    )
      continue
    const [positiveStart, positiveEnd] = positiveConnection.pointsToConnect
    const [negativeStart, negativeEnd] = negativeConnection.pointsToConnect
    const correspondingDistance =
      distance(positiveStart, negativeStart) +
      distance(positiveEnd, negativeEnd)
    const reversedDistance =
      distance(positiveStart, negativeEnd) +
      distance(positiveEnd, negativeStart)
    if (reversedDistance >= correspondingDistance) continue
    connectionsByName.set(negativeConnection.name, {
      ...negativeConnection,
      pointsToConnect: negativeConnection.pointsToConnect.toReversed(),
    })
    changed = true
  }
  if (!changed) return input
  return {
    ...input,
    connections: input.connections.map(
      (connection) => connectionsByName.get(connection.name)!,
    ),
  }
}
