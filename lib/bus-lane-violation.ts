import { offsetPath } from "./coupled-pair-routing"
import { distance, simplify } from "./geometry"
import { getBusBank, type BusBank } from "./get-bus-bank"
import { getSuppliedTerminalLayers } from "./get-supplied-terminal-layers"
import { hasBusLengthConstraints, hasLengthConstraints } from "./route-lengths"
import type {
  Bus,
  Connection,
  ConnectionName,
  Point,
  SimpleRouteJson,
  Trace,
} from "./types"

const tolerance = 1e-6

/** Offsetting one complete spine enforces both via rows, uniform pitch
 * through each bend and consistent pin order, in board-space mm. */
function bankIsOrdered(
  { bank, bus }: { bank: BusBank; bus: Bus },
  byName: ReadonlyMap<ConnectionName, Trace>,
): boolean {
  let spine: Point[] | undefined
  let pitch: number | undefined
  let layer: string | undefined
  let viaCount: number | undefined
  const canTune = bus.minLength !== undefined || bus.maxLengthSkew !== undefined
  for (const [index, { connection, from, to }] of bank.pins.entries()) {
    const trace = byName.get(connection.name)
    if (!trace?.route.length) return false
    let route = trace.route
    if (distance(from, route[0]) > distance(from, route.at(-1)!))
      route = route.toReversed()
    const vias = route.filter((p) => p.route_type === "via")
    viaCount ??= vias.length
    if (vias.length !== viaCount || vias.length === 1) return false
    if (vias.length === 2) {
      route = route.slice(route.indexOf(vias[0]) + 1, route.indexOf(vias[1]))
      if (
        !route.length ||
        distance(route[0], vias[0]) > tolerance ||
        distance(route.at(-1)!, vias[1]) > tolerance
      )
        return false
    }
    const wire = route[0]
    if (!wire || wire.route_type !== "wire") return false
    layer ??= wire.layer
    if (route.some((p) => p.route_type !== "wire" || p.layer !== layer))
      return false
    const path = simplify(route)
    if (path.length < 2) return false
    // Planar length tuning adds bends only where needed. Check that the
    // receivers stay in pin order, without requiring identical bends.
    if (viaCount === 0 && canTune) {
      const previous = bank.pins[index - 1]
      if (previous && to[bank.across] < previous.to[bank.across] - tolerance)
        return false
      continue
    }
    if (!spine) {
      spine = path
      continue
    }
    const [a, b] = spine
    const offset =
      ((b.x - a.x) * (path[0].y - a.y) - (b.y - a.y) * (path[0].x - a.x)) /
      distance(a, b)
    pitch ??= offset
    if (Math.abs(offset) < tolerance || path.length !== spine.length)
      return false
    // We choose a uniform via pitch. With no layer change the pins set
    // the offsets, including any tighter gap inside a differential pair.
    if (viaCount && Math.abs(offset - index * pitch) > tolerance) return false
    const expected = offsetPath(spine, offset)
    if (path.some((p, i) => distance(p, expected[i]) > tolerance)) return false
  }
  return true
}

// Simplifying one conductor at a time can move its bends off a shared spine.
export function orderedBankMembers(
  input: SimpleRouteJson,
  traces: Trace[],
): Set<ConnectionName> {
  const ordered = new Set<ConnectionName>()
  if (!input.buses?.length || hasLengthConstraints(input)) return ordered
  const byName = new Map<ConnectionName, Trace>()
  for (const trace of traces)
    if (trace.connection_name) byName.set(trace.connection_name, trace)
  for (const bus of input.buses) {
    const bank = getBusBank(
      input.connections.filter((c) => bus.connectionNames.includes(c.name)),
    )
    if (!bank || !bankIsOrdered({ bank, bus }, byName)) continue
    for (const pin of bank.pins) ordered.add(pin.connection.name)
  }
  return ordered
}

/** Core can express several timing checks on the same physical bus.
 * A DQS pair or a mask-to-strobe constraint does not define a new row. */
function isMatchingSubset(bus: Bus, buses: Bus[]): boolean {
  if (!hasBusLengthConstraints(bus)) return false
  // A port-to-port measurement can end on a tap of a branched signal.
  if (bus.lengthMatchingPaths?.length) return true
  const names = bus.connectionNames
  return buses.some(
    (group) =>
      group.connectionNames.length > names.length &&
      names.every((name) => group.connectionNames.includes(name)),
  )
}

/** A branch joining existing barrels can inherit aligned via sites.
 * The fixed fanout already owns that transition. */
function joinsSuppliedVia(
  input: SimpleRouteJson,
  connection: Connection,
): boolean {
  return connection.pointsToConnect.some(
    (terminal) =>
      terminal.layers &&
      getSuppliedTerminalLayers({ input, connection, terminal }),
  )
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
  const buses = input.buses ?? []
  for (const bus of buses) {
    if (isMatchingSubset(bus, buses)) continue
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
    if (!bank) continue
    if (
      bank.pins.every(({ connection }) => joinsSuppliedVia(input, connection))
    )
      continue
    if (!bankIsOrdered({ bank, bus }, byName))
      return `Bus ${bus.busId}: no parallel lane corridor`
  }
}
