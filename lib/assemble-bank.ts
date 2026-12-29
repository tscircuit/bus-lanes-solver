import { boardSegmentIsClear } from "./board-outline"
import { busLaneViolation } from "./bus-lane-violation"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { generatedEscapeHolesConflict } from "./expanded-signal-sites"
import { simplify } from "./geometry"
import { type BankLane, bankViaClearance } from "./project-bus-bank"
import { type RepairedBusDogbones, signalWidth } from "./repair-bus-dogbones"
import type {
  Connection,
  ConnectionName,
  PcbPortId,
  Point,
  SimpleRouteJson,
  Trace,
  Wire,
} from "./types"
import {
  type Copper,
  copperTooClose,
  fixedCopper,
  routeCopper,
  VectorScene,
} from "./vector-scene"

interface ParallelBus {
  connections: Connection[]
  escapes: Trace[]
  carriers: Trace[]
}

function addEscape({
  plan,
  input,
  copper,
  carrier,
  approach,
  site,
}: {
  plan: ParallelBus
  input: SimpleRouteJson
  copper: Copper[]
  carrier: Trace
  approach: Point[]
  site: Wire
}): boolean {
  const surface = site.layer === "top" ? "bottom" : "top"
  const diameter = input.minViaPadDiameter ?? 0.6
  const hole = input.minViaHoleDiameter ?? 0.3
  const radius = diameter / 2
  const clearance = bankViaClearance(input)
  if (!(diameter > hole && hole > 0)) return false
  // The through drill must clear both layers, including its own pads.
  if (
    !boardSegmentIsClear({
      input,
      start: site,
      end: site,
      copperRadiusMm: radius,
    })
  )
    return false
  if (
    copper.some((c) => copperTooClose(site, site, c, radius + clearance - 1e-8))
  )
    return false
  const escape: Trace = {
    ...carrier,
    pcb_trace_id: `escape_${carrier.connection_name}_${plan.escapes.length}`,
    route: [
      ...approach.map(({ x, y }): Wire => ({ ...site, x, y, layer: surface })),
      {
        route_type: "via",
        x: site.x,
        y: site.y,
        from_layer: surface,
        to_layer: site.layer,
        layers: ["top", "bottom"],
        via_diameter: diameter,
        via_hole_diameter: hole,
      },
      site,
    ],
  }
  if (
    generatedEscapeHolesConflict(input, [escape], plan.escapes) ||
    (input.traces &&
      generatedEscapeHolesConflict(input, [escape], input.traces))
  )
    return false
  plan.escapes.push(escape)
  copper.push(...fixedCopper({ ...input, obstacles: [], traces: [escape] }))
  return true
}

export function assembleBank({
  input,
  bank,
  surface,
}: {
  input: SimpleRouteJson
  bank: BankLane[]
  surface: string
}): RepairedBusDogbones | undefined {
  const plan: ParallelBus = { connections: [], carriers: [], escapes: [] }
  const copper = fixedCopper(input)
  const planar = bank[0].launch.length === 0
  let layer = surface
  if (!planar) layer = surface === "top" ? "bottom" : "top"
  for (const { connection, from, launch, carrier: path, landing } of bank) {
    const width = signalWidth(input, connection)
    const allowed = effectiveCarrierLayers(input, connection)
    const scene = new VectorScene(input, connection, width, copper)
    if (
      !allowed.includes(layer) ||
      !scene.pathVisible(launch) ||
      !scene.pathVisible(landing)
    )
      return
    const route = path.map(
      ({ x, y }): Wire => ({ route_type: "wire", x, y, width, layer }),
    )
    const carrier: Trace = {
      type: "pcb_trace",
      pcb_trace_id: `bus_lane_${connection.name}`,
      connection_name: connection.name,
      source_trace_id: connection.source_trace_id ?? connection.name,
      route,
    }
    const bridge = new VectorScene(
      input,
      { ...connection, pointsToConnect: route },
      width,
      copper,
    )
    if (!bridge.pathVisible(route)) return
    if (!planar) {
      const context = { plan, input, copper, carrier }
      if (
        !addEscape({ ...context, approach: simplify(launch), site: route[0] })
      )
        return
      if (
        !addEscape({
          ...context,
          approach: simplify(landing),
          site: route.at(-1)!,
        })
      )
        return
    }
    if (connection.pointsToConnect[0] !== from) route.reverse()
    // The next routing stage sees only this trace, even if another net
    // branch still needs to join it. Keep the original terminal order.
    const [start, end] = connection.pointsToConnect
    if (start.pcb_port_id && end.pcb_port_id)
      carrier.connectsTo = [start.pcb_port_id, end.pcb_port_id]
    plan.carriers.push(carrier)
    plan.connections.push({
      ...connection,
      pointsToConnect: [route[0], route.at(-1)!],
    })
    copper.push(...routeCopper(carrier))
  }
  if (planar) {
    if (busLaneViolation(input, plan.carriers)) return
    return { input, escapes: [], traces: plan.carriers }
  }
  return {
    input: {
      ...input,
      connections: plan.connections,
      traces: [...(input.traces ?? []), ...plan.escapes],
    },
    escapes: plan.escapes,
    traces: plan.carriers,
  }
}

// Several banks may branch at one physical port. Resolve every earlier
// branch when reserving its copper, without changing the emitted trace IDs.
export function sharedPadTraces({
  request,
  connections,
  traces,
}: {
  request: SimpleRouteJson
  connections: Connection[]
  traces: Trace[]
}): Trace[] {
  const owners = new Map<PcbPortId, ConnectionName>()
  for (const c of request.connections) {
    for (const p of c.pointsToConnect)
      if (p.pcb_port_id) owners.set(p.pcb_port_id, c.name)
  }
  const shared = new Map<ConnectionName, ConnectionName>()
  for (const c of connections) {
    for (const p of c.pointsToConnect) {
      const alias = p.pcb_port_id && owners.get(p.pcb_port_id)
      if (alias) shared.set(c.name, alias)
    }
  }
  return traces.map((t) => {
    const alias = t.connection_name && shared.get(t.connection_name)
    if (!alias) return t
    return { ...t, connection_name: alias }
  })
}
