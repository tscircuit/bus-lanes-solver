import { getComponentPad } from "./get-component-pad"
import { clearanceToCopper, fixedCopper } from "./vector-scene"
import type { Connection, SimpleRouteJson, Terminal } from "./types"

/** True only for a component pad with no supplied connected copper at the
 * terminal. Points use board-world mm (+X right, +Y up); handoffs are not pads. */
export function isUnroutedComponentPad(
  input: SimpleRouteJson,
  connection: Connection,
  point: Terminal,
): boolean {
  const owners = new Set(
    [
      connection.name,
      connection.source_trace_id,
      point.pointId,
      point.pcb_port_id,
    ].filter((s): s is string => !!s),
  )
  const layers = point.layers ?? [point.layer]
  if (!getComponentPad({ input, connection, point })) return false
  return !fixedCopper({ ...input, obstacles: [] }).some(
    (c) =>
      layers.includes(c.layer) &&
      c.owners.some((id) => owners.has(id)) &&
      clearanceToCopper(point, point, c) <= 1e-8,
  )
}
