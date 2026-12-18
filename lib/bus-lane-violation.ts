import { offsetPath } from "./coupled-pair-routing"
import { distance, pointSegmentDistanceToPoints, simplify } from "./geometry"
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
  bank: BusBank,
  byName: ReadonlyMap<ConnectionName, Trace>,
): boolean {
  let spine: Point[] | undefined
  let pitch: number | undefined
  let layer: string | undefined
  let viaCount: number | undefined
  for (const [index, { connection, from }] of bank.pins.entries()) {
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

// A bend may slide along the neighboring lane as the pin pitch changes.
// Bound the gap in both directions so an outer lane cannot peel away.
function staysBeside(path: Point[], neighbor: Point[], pitch: number): boolean {
  for (const bend of path) {
    const close = neighbor.some(
      (point, i) =>
        i > 0 &&
        pointSegmentDistanceToPoints(bend, neighbor[i - 1], point) <=
          pitch + tolerance,
    )
    if (!close) return false
  }
  return true
}

/** Without a via row, the pin pitches may differ. The receivers must keep
 * their order and each approach must stay between its own two pin positions.
 * Only a signal that needs length tuning may leave that interval. */
function planarBankIsOrdered({
  bank,
  buses,
  byName,
}: {
  bank: BusBank
  buses: Bus[]
  byName: ReadonlyMap<ConnectionName, Trace>
}): boolean {
  const { pins, across } = bank
  const tuned = new Set(
    buses
      .filter(
        (bus) => bus.minLength !== undefined || bus.maxLengthSkew !== undefined,
      )
      .flatMap((bus) => bus.connectionNames),
  )
  let previous: Point[] | undefined
  for (const [index, { connection, from, to }] of pins.entries()) {
    const neighbor = pins[index - 1]
    if (neighbor && to[across] < neighbor.to[across] - tolerance) return false
    const trace = byName.get(connection.name)
    if (!trace || trace.route.length < 2) return false
    let path: Point[] = trace.route
    if (trace.curvedSegments?.length && tuned.has(connection.name)) {
      const curves = new Set(trace.curvedSegments)
      // A tuning wave can include a straight segment between arcs.
      // Check pitch at its outer anchors and keep ordinary bends.
      for (const end of trace.curvedSegments) {
        if (curves.has(end + 2)) curves.add(end + 1)
      }
      path = path.filter((_, i) => !curves.has(i) || !curves.has(i + 1))
    }
    if (path.length < 2) return false
    if (previous) {
      const pitch = Math.max(
        distance(from, neighbor.from),
        distance(to, neighbor.to),
      )
      if (
        !staysBeside(path, previous, pitch) ||
        !staysBeside(previous, path, pitch)
      )
        return false
    }
    previous = path
    const low = Math.min(from[across], to[across]) - tolerance
    const high = Math.max(from[across], to[across]) + tolerance
    for (const p of trace.route) {
      if (p.route_type !== "wire" || p.layer !== from.layer) return false
      if (!tuned.has(connection.name) && (p[across] < low || p[across] > high))
        return false
    }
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
    if (!bank || !bankIsOrdered(bank, byName)) continue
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
    if (
      !bankIsOrdered(bank, byName) &&
      !planarBankIsOrdered({ bank, buses, byName })
    )
      return `Bus ${bus.busId}: no parallel lane corridor`
  }
}
