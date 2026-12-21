import type { Connection, SimpleRouteJson, Trace, Terminal, Via } from "./types"

export interface BranchAccess {
  connection: Connection
  attached?: Terminal[]
  vias?: Via[]
  pending?: Terminal[]
  reservation?: boolean
}

/** Reserve channels only for known later requests. A tap is allowed to
 * share the current signal's copper. It is never part of the output. */
export function branchAccess({
  input,
  connections,
  references,
  width,
}: {
  input: SimpleRouteJson
  connections: Connection[]
  references: Trace[]
  width: number
}): BranchAccess[] {
  const demands: BranchAccess[] = connections.map((connection) => ({
    connection,
  }))
  const byPort = new Map(
    input.connections.flatMap((c) =>
      c.pointsToConnect.map((p) => [p.pcb_port_id, c] as const),
    ),
  )
  const fixed = new Map(references.map((t) => [t.connection_name, t]))
  const planned = new Map(demands.map((d) => [d.connection.name, d]))
  for (const later of input.pendingRoutingAccess ?? []) {
    for (const c of later.connections) {
      if (
        c.pointsToConnect.length < 2 ||
        !c.pointsToConnect.every((p) => p.pcb_port_id && p.layer && !p.layers)
      )
        continue
      const attached = c.pointsToConnect.filter((p) =>
        byPort.has(p.pcb_port_id),
      )
      const connection = { ...c, nominalTraceWidth: width }
      if (!attached.length) {
        demands.push({ connection, reservation: true })
        continue
      }
      const owner = byPort.get(attached[0].pcb_port_id)!
      if (!attached.every((p) => byPort.get(p.pcb_port_id) === owner)) continue
      if (owner.netConnectionName === c.name) {
        for (const p of owner.pointsToConnect) {
          if (!attached.some((q) => q.pcb_port_id === p.pcb_port_id))
            attached.push(p)
        }
        connection.pointsToConnect = [
          ...new Set([...c.pointsToConnect, ...attached]),
        ]
      }
      if (attached.length !== owner.pointsToConnect.length) continue
      const pending = c.pointsToConnect.filter((p) => !attached.includes(p))
      if (!pending.length) continue
      const active = planned.get(owner.name)
      if (active) {
        active.pending = pending
        continue
      }
      const trace = fixed.get(owner.name)
      if (!trace) continue
      connection.source_trace_id = owner.name
      demands.push({
        connection,
        attached,
        vias: trace.route.filter((p) => p.route_type === "via"),
        reservation: true,
      })
    }
  }
  return demands
}
