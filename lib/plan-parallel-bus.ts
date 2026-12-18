import { getBusBank } from "./get-bus-bank"
import { simplify } from "./geometry"
import { boardSegmentIsClear } from "./board-outline"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { generatedEscapeHolesConflict } from "./expanded-signal-sites"
import { bankViaClearance, projectBusBank } from "./project-bus-bank"
import { signalWidth, type RepairedBusDogbones } from "./repair-bus-dogbones"
import { hasLengthConstraints } from "./route-lengths"
import type { Connection, SimpleRouteJson, Point, Trace, Wire } from "./types"
import {
  copperTooClose,
  fixedCopper,
  routeCopper,
  VectorScene,
  type Copper,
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
  if (generatedEscapeHolesConflict(input, [escape], plan.escapes)) return false
  plan.escapes = [...plan.escapes, escape]
  copper.push(...fixedCopper({ ...input, obstacles: [], traces: [escape] }))
  return true
}

/** Try a complete bank before assigning sites one pin at a time. Only
 * return a plan when all members can use the same ordered carrier. */
export function planParallelBus(
  input: SimpleRouteJson,
): RepairedBusDogbones | undefined {
  if (
    input.traces?.length ||
    input.buses?.length !== 1 ||
    hasLengthConstraints(input) ||
    input.connections.length < 2 ||
    input.layerCount !== 2
  )
    return
  const [bus] = input.buses
  if (bus.preferredLayer || bus.preferredLayers?.length) return
  const surface = input.connections[0].pointsToConnect[0]?.layer
  if (surface !== "top" && surface !== "bottom") return
  for (const connection of input.connections) {
    if (
      !bus.connectionNames.includes(connection.name) ||
      connection.pointsToConnect.length !== 2
    )
      return
    if (connection.pointsToConnect.some((p) => p.layers || p.layer !== surface))
      return
  }
  const row = getBusBank(input.connections)
  if (!row) return
  const bank = projectBusBank(input, row)
  if (!bank) return
  const plan: ParallelBus = { connections: [], carriers: [], escapes: [] }
  const copper = fixedCopper(input)
  const layer = surface === "top" ? "bottom" : "top"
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
    const context = { plan, input, copper, carrier }
    if (!addEscape({ ...context, approach: simplify(launch), site: route[0] }))
      return
    if (
      !addEscape({
        ...context,
        approach: simplify(landing),
        site: route.at(-1)!,
      })
    )
      return
    if (connection.pointsToConnect[0] !== from) route.reverse()
    plan.carriers.push(carrier)
    plan.connections.push({
      ...connection,
      pointsToConnect: [route[0], route.at(-1)!],
    })
    copper.push(...routeCopper(carrier))
  }
  return {
    input: { ...input, connections: plan.connections, traces: plan.escapes },
    escapes: plan.escapes,
    traces: plan.carriers,
  }
}
