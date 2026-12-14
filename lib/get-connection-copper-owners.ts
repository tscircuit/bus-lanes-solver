import type {
  Connection,
  ConnectionName,
  PcbPortId,
  SimpleRouteJson,
} from "./types"

type CopperOwnerId = ConnectionName | PcbPortId

/** A named timing path and its siblings can belong to one electrical net. */
export function getConnectionCopperOwners({
  input,
  connection,
}: {
  input: SimpleRouteJson
  connection: Connection
}): Set<CopperOwnerId> {
  const netConnectionName =
    connection.netConnectionName ??
    connection.parentConnectionName ??
    connection.name
  const siblings = input.connections.filter(
    (candidate) =>
      (candidate.netConnectionName ??
        candidate.parentConnectionName ??
        candidate.name) === netConnectionName,
  )
  return new Set(
    [connection, ...siblings]
      .flatMap((member) => [
        member.name,
        member.source_trace_id,
        member.netConnectionName,
        ...member.pointsToConnect.flatMap((point) => [
          point.pointId,
          point.pcb_port_id,
        ]),
      ])
      .filter((owner): owner is CopperOwnerId => owner !== undefined),
  )
}
