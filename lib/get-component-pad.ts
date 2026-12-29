import type { Connection, Obstacle, SimpleRouteJson, Terminal } from "./types"

/** Find the owned component pad containing a terminal in board-world mm.
 * Attached same-net copper does not change the terminal's pad identity. */
export function getComponentPad({
  input,
  connection,
  point,
}: {
  input: SimpleRouteJson
  connection: Connection
  point: Terminal
}): Obstacle | undefined {
  const owners = new Set(
    [
      connection.name,
      connection.source_trace_id,
      point.pointId,
      point.pcb_port_id,
    ].filter((owner): owner is string => !!owner),
  )
  const layers = point.layers ?? [point.layer]
  return input.obstacles.find((pad) => {
    if (
      !pad.componentId ||
      !pad.connectedTo.some((id) => owners.has(id)) ||
      !pad.layers.some((layer) => layers.includes(layer))
    )
      return false
    const angle = (-(pad.ccwRotationDegrees ?? 0) * Math.PI) / 180
    const dx = point.x - pad.center.x
    const dy = point.y - pad.center.y
    if (pad.shape === "circle")
      return Math.hypot(dx, dy) <= pad.width / 2 + 1e-8
    const x = dx * Math.cos(angle) - dy * Math.sin(angle)
    const y = dx * Math.sin(angle) + dy * Math.cos(angle)
    return (
      Math.abs(x) <= pad.width / 2 + 1e-8 &&
      Math.abs(y) <= pad.height / 2 + 1e-8
    )
  })
}
