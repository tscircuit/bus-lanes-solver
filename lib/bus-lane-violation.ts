import { offsetPath } from "./coupled-pair-routing"
import { distance, simplify } from "./geometry"
import { getBusBank, type BusBank } from "./get-bus-bank"
import type { ConnectionName, Point, SimpleRouteJson, Trace } from "./types"

const tolerance = 1e-6

/** Offsetting one complete spine enforces both via rows, uniform pitch
 * through each bend and consistent pin order, in board-space mm. */
function bankIsOrdered(
  bank: BusBank,
  byName: ReadonlyMap<ConnectionName, Trace>,
): boolean {
  let spine: Point[] | undefined
  let pitch: number | undefined
  let layer: string | undefined
  let viaCount: number | undefined
  for (const [index, { connection, from }] of bank.pins.entries()) {
    const trace = byName.get(connection.name)
    if (!trace) return false
    let route = trace.route
    if (distance(from, route[0]) > distance(from, route.at(-1)!))
      route = route.toReversed()
    const vias = route.filter((p) => p.route_type === "via")
    viaCount ??= vias.length
    if (vias.length !== viaCount || vias.length === 1) return false
    if (vias.length === 2)
      route = route.slice(route.indexOf(vias[0]) + 1, route.indexOf(vias[1]))
    const wire = route[0]
    if (!wire || wire.route_type !== "wire") return false
    layer ??= wire.layer
    if (route.some((p) => p.route_type !== "wire" || p.layer !== layer))
      return false
    const path = simplify(route)
    if (path.length < 2) return false
    if (!spine) {
      spine = path
      continue
    }
    const [a, b] = spine
    pitch ??=
      ((b.x - a.x) * (path[0].y - a.y) - (b.y - a.y) * (path[0].x - a.x)) /
      distance(a, b)
    if (Math.abs(pitch) < tolerance || path.length !== spine.length)
      return false
    const expected = offsetPath(spine, index * pitch)
    if (path.some((p, i) => distance(p, expected[i]) > tolerance)) return false
  }
  return true
}

export function busLaneViolation(
  input: SimpleRouteJson,
  traces: Trace[],
): string | undefined {
  const byName = new Map<ConnectionName, Trace>()
  const names = new Set(input.buses?.flatMap((bus) => bus.connectionNames))
  for (const trace of traces) {
    const name = trace.connection_name
    if (!name || !names.has(name)) continue
    if (trace.route.filter((p) => p.route_type === "via").length > 2)
      return `${name} exceeds the two-via lane limit`
    byName.set(name, trace)
  }
  for (const bus of input.buses ?? []) {
    // A differential pair has a coupled section and independent tuning at
    // each end. Its spacing and maximum uncoupled length are checked separately.
    if (
      bus.connectionNames.length === 2 &&
      input.differentialPairs?.some((pair) =>
        pair.connectionNames.every((name) =>
          bus.connectionNames.includes(name),
        ),
      )
    )
      continue
    const bank = getBusBank(
      input.connections.filter((c) => bus.connectionNames.includes(c.name)),
    )
    if (bank && !bankIsOrdered(bank, byName))
      return `Bus ${bus.busId}: no parallel lane corridor`
  }
}
