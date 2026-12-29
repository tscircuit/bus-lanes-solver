import type { SimpleRouteJson, ConnectionName } from "./types"
export function scopeInput(
  input: SimpleRouteJson,
  names: ReadonlySet<ConnectionName>,
): SimpleRouteJson {
  return {
    ...input,
    connections: input.connections.filter((connection) =>
      names.has(connection.name),
    ),
    buses: input.buses
      ?.map((bus) => ({
        ...bus,
        connectionNames: bus.connectionNames.filter((name) => names.has(name)),
        lengthMatchingPaths: bus.lengthMatchingPaths?.filter((path) =>
          names.has(path.connectionName),
        ),
      }))
      .filter((bus) => bus.connectionNames.length),
    differentialPairs: input.differentialPairs?.filter((pair) =>
      pair.connectionNames.every((name) => names.has(name)),
    ),
  }
}
