import { measureSignalPath } from "./measure-signal-path"
import { distance } from "./geometry"
import type { Connection, Obstacle, SimpleRouteJson, Terminal } from "./types"

/** Native pads at a paired endpoint, including the pad at the other end of an
 * attached fanout. Positions are board-world mm, +X right and +Y up. Other
 * terminals on the same electrical net do not belong to this endpoint. */
export function getCoupledEndpointPads({
  input,
  connection,
  terminal,
}: {
  input: SimpleRouteJson
  connection: Connection
  terminal: Terminal
}): Obstacle[] {
  const owners = new Set(
    [connection.name, connection.source_trace_id].filter(
      (owner): owner is string => owner !== undefined,
    ),
  )
  const anchors = [terminal]
  for (const trace of input.traces ?? []) {
    if (
      !owners.has(trace.connection_name ?? "") &&
      !owners.has(trace.source_trace_id ?? "")
    )
      continue
    const first = trace.route[0]
    const last = trace.route.at(-1)
    if (!first || !last) continue
    for (const [handoff, pad] of [
      [first, last],
      [last, first],
    ]) {
      if (
        handoff.route_type !== "wire" ||
        pad.route_type !== "wire" ||
        distance(handoff, terminal) >= 1e-8
      )
        continue
      if (
        measureSignalPath({
          input,
          traces: [trace],
          connectionName: connection.name,
          from: terminal,
          to: handoff,
        }) !== null
      )
        anchors.push(pad)
    }
  }
  for (const anchor of anchors) {
    const pads = input.obstacles.filter(
      (pad) =>
        pad.componentId &&
        pad.connectedTo.some((owner) => owners.has(owner)) &&
        pad.layers.includes(anchor.layer) &&
        distance(pad.center, anchor) < 1e-8,
    )
    if (pads.length) return pads
  }
  return []
}
