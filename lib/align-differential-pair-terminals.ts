import { distance } from "./geometry"
import type { SimpleRouteJson } from "./types"

/** Pair corresponding ends in the private geometry view. Board-world terminal
 * positions (mm, +X right, +Y up), identities and supplied copper stay fixed. */
export function alignDifferentialPairTerminals({
  input,
  pair,
}: {
  input: SimpleRouteJson
  pair: NonNullable<SimpleRouteJson["differentialPairs"]>[number]
}): SimpleRouteJson {
  const positive = input.connections.find(
    (connection) => connection.name === pair.connectionNames[0],
  )
  const negative = input.connections.find(
    (connection) => connection.name === pair.connectionNames[1],
  )
  if (
    positive?.pointsToConnect.length !== 2 ||
    negative?.pointsToConnect.length !== 2
  )
    return input
  const [positiveStart, positiveEnd] = positive.pointsToConnect
  const [negativeStart, negativeEnd] = negative.pointsToConnect
  const direct =
    distance(positiveStart, negativeStart) + distance(positiveEnd, negativeEnd)
  const reversed =
    distance(positiveStart, negativeEnd) + distance(positiveEnd, negativeStart)
  if (reversed >= direct) return input
  return {
    ...input,
    connections: input.connections.map((connection) => {
      if (connection !== negative) return connection
      return {
        ...connection,
        pointsToConnect: connection.pointsToConnect.toReversed(),
      }
    }),
  }
}
