import type { SimpleRouteJson } from "./types"

/** Independently named coupled paths may share one electrical net. */
export function hasSharedPairNets(input: SimpleRouteJson): boolean {
  const pairedConnectionNames = new Set(
    input.differentialPairs?.flatMap((pair) => pair.connectionNames),
  )
  const pairedNetNames = input.connections
    .filter((connection) => pairedConnectionNames.has(connection.name))
    .map((connection) => connection.netConnectionName ?? connection.name)
  return new Set(pairedNetNames).size < pairedNetNames.length
}
