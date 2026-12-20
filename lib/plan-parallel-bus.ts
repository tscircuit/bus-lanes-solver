import {
  blockingDetour,
  nearbyBanks,
  type PlacedBank,
  prioritizeSharedPorts,
} from "./nearby-banks"
import { routeParallelSpan, type SpanSearch } from "./route-parallel-span"
import { joinSignalEscapes } from "./join-signal-escapes"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { busLaneViolation } from "./bus-lane-violation"
import { routeBusBank } from "./route-bus-bank"
import { getBusBank } from "./get-bus-bank"
import { distance, simplify } from "./geometry"
import { boardSegmentIsClear } from "./board-outline"
import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { generatedEscapeHolesConflict } from "./expanded-signal-sites"
import {
  type BankLane,
  bankViaClearance,
  projectBusBank,
  projectPlanarBank,
} from "./project-bus-bank"
import { signalWidth, type RepairedBusDogbones } from "./repair-bus-dogbones"
import { hasLengthConstraints } from "./route-lengths"
import type {
  ConnectionName,
  PcbPortId,
  Connection,
  SimpleRouteJson,
  Point,
  Trace,
  Wire,
} from "./types"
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

function assembleBank({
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

/** Reject overlapping groups before reserving any copper. Timing groups,
 * preferred layers and fanout sites belong to the existing matched search. */
function bankRequests(input: SimpleRouteJson): SimpleRouteJson[] | undefined {
  if (
    input.layerCount !== 2 ||
    !input.buses?.length ||
    hasLengthConstraints(input)
  )
    return
  const remaining = new Map<ConnectionName, Connection>(
    input.connections.map((c) => [c.name, c]),
  )
  const requests: SimpleRouteJson[] = []
  for (const bus of input.buses) {
    if (
      bus.connectionNames.length < 2 ||
      bus.lengthMatchingPaths?.length ||
      bus.preferredLayer ||
      bus.preferredLayers?.length
    )
      return
    const connections: Connection[] = []
    for (const name of bus.connectionNames) {
      const connection = remaining.get(name)
      if (!connection || connection.pointsToConnect.length !== 2) return
      remaining.delete(name)
      connections.push(connection)
    }
    const surface = connections[0].pointsToConnect[0].layer
    if (surface !== "top" && surface !== "bottom") return
    if (
      connections.some((c) =>
        c.pointsToConnect.some((p) => p.layers || p.layer !== surface),
      )
    )
      return
    requests.push({ ...input, buses: [bus], connections })
  }
  if (!remaining.size) return requests
}

function* planBank({
  input,
  reserveBanks = false,
  retry,
}: {
  input: SimpleRouteJson
  reserveBanks?: boolean
  retry?: "shared" | "wider" | "outside" | "turn"
}): Generator<void, RepairedBusDogbones | undefined> {
  const surface = input.connections[0].pointsToConnect[0].layer
  // Cap the work per alternative so a single projected bank cannot
  // exhaust the search before trying a straight span.
  let remaining = 1_600
  for (const bank of routeBusBank({ input, reserveBanks, retry })) {
    if (retry && remaining-- <= 0) return
    if (!bank) {
      yield
      continue
    }
    const plan = assembleBank({ input, bank, surface })
    if (plan) return plan
  }
}

/** Each new bank sees the previous carriers and both via rows. A failed
 * bank discards the whole tentative plan, leaving the original input intact. */
export function* planParallelBuses(
  input: SimpleRouteJson,
): Generator<void, RepairedBusDogbones | undefined> {
  const requests = bankRequests(input)
  if (!requests) return
  if (requests.length === 1) {
    if (input.traces?.length) return
    const row = getBusBank(input.connections)
    if (!row) return
    const surface = row.pins[0].from.layer
    for (const project of [projectPlanarBank, projectBusBank]) {
      const bank = project(input, row)
      if (!bank) continue
      const plan = assembleBank({ input, bank, surface })
      if (plan) return plan
    }
    return yield* planBank({ input })
  }

  const first = yield* tryBankOrder({ input, requests: requests.slice() })
  if (first || input.traces?.length) return first
  // A blocked bank can cycle back to the front while another wide bank
  // remains last. Give the widest corridors first choice on that retry.
  const widestFirst = requests.sort(
    (a, b) => b.connections.length - a.connections.length,
  )
  const direct = yield* tryBankOrder({
    input,
    requests: widestFirst.slice(),
    reserveBanks: true,
  })
  if (direct) return direct

  // Defer blocked banks until we know which straight channels remain.
  const placed: PlacedBank[] = []
  let alternative: PlacedBank[] = []
  for (const order of bankOrders(widestFirst)) {
    const banks = order === widestFirst ? placed : []
    const packed = yield* planBanksInOrder({
      input,
      requests: order,
      reserveBanks: true,
      deferBlocked: true,
      placed: banks,
    })
    if (!("blocked" in packed)) return packed
    if (banks !== placed && banks.length >= alternative.length)
      alternative = banks
  }
  if (placed.length) {
    const plan = yield* repackBanks({ input, placed, requests: widestFirst })
    if (plan) return plan
  }
  // With one or two blocked banks, keep the best alternate packing.
  // Put the smaller bank back first, leaving the wide one room to turn.
  if (alternative.length && requests.length - alternative.length <= 2)
    return yield* repackBanks({
      input,
      placed: alternative,
      requests: widestFirst.toReversed(),
      allowTurn: true,
    })
}

// Short, wide banks have little room to fan out. Long, wide banks need
// the most free space. Prefer each in turn if width alone is insufficient.
function* bankOrders(widest: SimpleRouteJson[]): Generator<SimpleRouteJson[]> {
  yield widest
  const banks = widest.map((request) => {
    const width = request.connections.length
    const span = Math.max(
      ...request.connections.map(({ pointsToConnect: [a, b] }) =>
        distance(a, b),
      ),
    )
    return {
      request,
      density: width / Math.max(span, request.minTraceWidth),
      weightedArea: width * width * span,
    }
  })
  for (const key of ["density", "weightedArea"] as const) {
    const order = banks
      .slice()
      .sort((a, b) => b[key] - a[key])
      .map(({ request }) => request)
    if (order.some((bank, i) => bank !== widest[i])) yield order
  }
}

interface BankOrder {
  placed?: PlacedBank[]
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  deferBlocked?: boolean
  reserveBanks?: boolean
}

function* tryBankOrder(
  order: BankOrder,
): Generator<void, RepairedBusDogbones | undefined> {
  // A narrow bank can take the only corridor that fits a wider one.
  // Retry with the blocked bank first, at most once per bank.
  const { requests } = order
  const triedFirst = new Set<SimpleRouteJson>()
  while (!triedFirst.has(requests[0])) {
    triedFirst.add(requests[0])
    const result = yield* planBanksInOrder(order)
    if (!("blocked" in result)) return result
    requests.splice(requests.indexOf(result.blocked), 1)
    requests.unshift(result.blocked)
  }
}

// Two branches on the same physical pad may leave it in different banks.
// Scope the alias to this search and keep both original trace IDs.
function withSharedPadOwner({
  connection,
  ownerByPort,
}: {
  connection: Connection
  ownerByPort: Map<PcbPortId, ConnectionName>
}): Connection {
  if (connection.netConnectionName || connection.parentConnectionName)
    return connection
  for (const { pcb_port_id } of connection.pointsToConnect) {
    if (!pcb_port_id) continue
    const owner = ownerByPort.get(pcb_port_id)
    if (owner) return { ...connection, netConnectionName: owner }
  }
  return connection
}

function* spanPlan(
  input: SimpleRouteJson,
  mode: SpanSearch = "initial",
): Generator<void, RepairedBusDogbones | undefined> {
  for (const bank of routeParallelSpan(input, mode)) {
    if (!bank) {
      yield
      continue
    }
    const plan = assembleBank({ input, bank, surface: "top" })
    if (!plan) continue
    const valid = plan.traces.every((t) =>
      joinedSignalGeometryIsValid({
        input,
        trace: joinSignalEscapes(
          t,
          plan.escapes.filter((e) => e.connection_name === t.connection_name),
        ),
      }),
    )
    if (valid) return plan
  }
}

// Several banks may branch at one physical port. Resolve every earlier
// branch when reserving its copper, without changing the emitted trace IDs.
function sharedPadTraces({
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

function* planBanksInOrder({
  input,
  requests,
  reserveBanks,
  deferBlocked,
  placed,
}: BankOrder): Generator<
  void,
  RepairedBusDogbones | { blocked: SimpleRouteJson }
> {
  const escapes: Trace[] = []
  const traces: Trace[] = []
  const connections: Connection[] = []
  const ownerByPort = new Map<PcbPortId, ConnectionName>()
  const original: Connection[] = []
  const pending: SimpleRouteJson[] = []
  for (const request of requests) {
    const inputForBank = {
      ...request,
      connections: request.connections.map((connection) =>
        withSharedPadOwner({ connection, ownerByPort }),
      ),
      traces: [...(input.traces ?? []), ...escapes, ...traces],
    }
    const plan = yield* planBank({ input: inputForBank, reserveBanks })
    if (!plan) {
      if (!deferBlocked) return { blocked: request }
      pending.push(request)
      continue
    }
    placed?.push({ request, plan })
    original.push(...request.connections)
    for (const connection of request.connections) {
      for (const { pcb_port_id } of connection.pointsToConnect) {
        if (pcb_port_id) ownerByPort.set(pcb_port_id, connection.name)
      }
    }
    connections.push(...plan.input.connections)
    escapes.push(...plan.escapes)
    traces.push(...plan.traces)
  }
  for (const request of pending) {
    const fixed = sharedPadTraces({
      request,
      connections: original,
      traces: [...escapes, ...traces],
    })
    const plan = yield* spanPlan({ ...request, traces: fixed })
    if (!plan) return { blocked: request }
    original.push(...request.connections)
    connections.push(...plan.input.connections)
    escapes.push(...plan.escapes)
    traces.push(...plan.traces)
  }
  return {
    input: {
      ...input,
      connections,
      traces: [...(input.traces ?? []), ...escapes],
    },
    escapes,
    traces,
  }
}

// Keep every unaffected bank intact. A tentative replacement is discarded
// unless the new bank and every displaced bank can all be put back.
function* insertBank({
  request,
  placed,
  moving,
  strategy,
}: {
  request: SimpleRouteJson
  placed: PlacedBank[]
  moving: PlacedBank[]
  strategy: "incoming" | "wider" | "outside" | "turn"
}): Generator<void, PlacedBank[] | undefined> {
  const next = placed.filter((bank) => !moving.includes(bank))
  const displaced = moving.map((bank) => bank.request)
  const wideFirst = strategy === "wider" || strategy === "outside"
  const order = wideFirst ? [...displaced, request] : [request, ...displaced]
  for (const current of order) {
    const traces = sharedPadTraces({
      request: current,
      connections: next.flatMap((b) => b.request.connections),
      traces: [
        ...next.flatMap((b) => b.plan.traces),
        ...next.flatMap((b) => b.plan.escapes),
      ],
    })
    const input = { ...current, traces }
    let plan: RepairedBusDogbones | undefined
    if (strategy === "turn" && current === request) {
      plan = yield* planBank({ input, reserveBanks: true, retry: "turn" })
      if (!plan) return
    } else if (strategy === "turn") {
      plan = yield* planBank({ input, reserveBanks: true })
    } else if (strategy !== "incoming" && current !== request) {
      plan = yield* planBank({ input, reserveBanks: true, retry: strategy })
      if (!plan && strategy === "outside") return
    }
    plan ??= yield* planBank({ input, reserveBanks: true, retry: "shared" })
    const local = moving.length > 1 || wideFirst
    plan ??= yield* spanPlan(input, local ? "local" : "initial")
    if (!plan && !moving.length) plan = yield* spanPlan(input, "fromVia")
    if (!plan) return
    next.push({ request: current, plan })
  }
  return next
}

function* fitBank({
  request,
  placed,
}: {
  request: SimpleRouteJson
  placed: PlacedBank[]
}): Generator<void, PlacedBank[] | undefined> {
  const direct = yield* insertBank({
    request,
    placed,
    moving: [],
    strategy: "incoming",
  })
  if (direct) return direct
  for (const moving of nearbyBanks({ request, placed })) {
    for (const strategy of ["wider", "incoming"] as const) {
      const next = yield* insertBank({ request, placed, moving, strategy })
      if (next) return next
    }
  }
  const blocker = blockingDetour({ placed, request })
  if (blocker)
    return yield* insertBank({
      request,
      placed,
      moving: [blocker],
      strategy: "outside",
    })
}

function* repackBanks({
  allowTurn = false,
  input,
  placed,
  requests,
}: {
  input: SimpleRouteJson
  placed: PlacedBank[]
  requests: SimpleRouteJson[]
  allowTurn?: boolean
}): Generator<void, RepairedBusDogbones | undefined> {
  const pending = requests.filter(
    (request) => !placed.some((b) => b.request === request),
  )
  while (pending.length) {
    const request = pending.shift()!
    let next: PlacedBank[] | undefined
    if (allowTurn && !pending.length) {
      const moving = nearbyBanks({ request, placed }).next().value
      if (moving)
        next = yield* insertBank({ request, placed, moving, strategy: "turn" })
    } else {
      next = yield* fitBank({ request, placed })
    }
    if (!next) return
    const moved = next.filter((bank) => !placed.includes(bank))
    prioritizeSharedPorts({ pending, moved })
    placed = next
  }
  const escapes = placed.flatMap((b) => b.plan.escapes)
  const connections = placed.flatMap((b) => b.plan.input.connections)
  return {
    input: { ...input, connections, traces: escapes },
    escapes,
    traces: placed.flatMap((b) => b.plan.traces),
  }
}
