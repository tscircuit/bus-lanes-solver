import { BoardGrid } from "./board-branches/board-grid"
import { supportsGrid } from "./board-branches/route-board-branches"
import { FailedSurfaceRows } from "./failed-surface-rows"
import { planDense } from "./dense-field/plan-dense"
import { routeInterlockingColumns } from "./route-interlocking-columns"
import { routeBallFold } from "./route-ball-fold"
import { routeChannelBanks } from "./route-channel-banks"
import { withCopper } from "./reconnect-bank"
import { routeAdjacentEdges } from "./route-adjacent-edges"
import { planArrayLanding } from "./plan-array-landing"
import { planBank, spanPlan, spanPlans } from "./plan-bank"
import { planChannel } from "./plan-channel"
import { routePlannedRow } from "./route-planned-row"
import type { PlannedRow } from "./channel-rows"
import { routeOuterCorner } from "./outer-corner"
import { routeOpposingRows } from "./route-opposing-rows"
import { routeFacingRows } from "./route-facing-rows"
import { routeBlocked, routeBranchRows } from "./retry-rows"
import { routePackageRows } from "./route-package-rows"
import { sharedCorners } from "./corner-banks"
import { routeCornerBanks } from "./route-corner-banks"
import { sharedField, routeSharedField } from "./route-mixed-landing"
import { sharedEdge, sharedPortPlans } from "./shared-port-rows"
import { assembleBank, sharedPadTraces } from "./assemble-bank"
import { bankCopper, crossingCount, relocateBusRow } from "./relocate-bus-row"
import {
  interleavedBanks,
  routeFieldBanks,
  finishBanks,
} from "./route-field-banks"
import { retrySharedLanding } from "./retry-shared-landing"
import {
  blockingDetour,
  nearbyBanks,
  sharedPortCount,
  placedPorts,
  type PlacedBank,
  prioritizeSharedPorts,
  prioritizeCoveredPads,
} from "./nearby-banks"
import { getBusBank } from "./get-bus-bank"
import { distance } from "./geometry"
import { projectBusBank, projectPlanarBank } from "./project-bus-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { hasLengthConstraints } from "./route-lengths"
import type {
  BusLengthMatchingPath,
  ConnectionName,
  PcbPortId,
  Connection,
  SimpleRouteJson,
  Trace,
} from "./types"

function withGridMargin(input: SimpleRouteJson): SimpleRouteJson {
  if (input.defaultObstacleMargin !== undefined) return input
  return { ...input, defaultObstacleMargin: input.minTraceToPadEdgeClearance }
}

export function canPlanSurfaceAccess(input: SimpleRouteJson): boolean {
  return Boolean(bankRequests(input) && supportsGrid(withGridMargin(input)))
}

function matchesTerminals(
  path: BusLengthMatchingPath,
  connection?: Connection,
): boolean {
  if (!connection || path.pcbPortIds[0] === path.pcbPortIds[1]) return false
  return path.pcbPortIds.every((id, index) => {
    const terminal = connection.pointsToConnect.find(
      (p) => p.pcb_port_id === id,
    )
    if (!terminal) return false
    const point = index === 0 ? path.from : path.to
    return (
      !point ||
      (point.layer === terminal.layer && distance(point, terminal) < 1e-6)
    )
  })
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
      bus.preferredLayer ||
      bus.preferredLayers?.length
    )
      return
    // Core identifies the measured terminals even on untimed lanes.
    // A reference to other copper still needs the matched search.
    const members = new Set(bus.connectionNames)
    for (const path of bus.lengthMatchingPaths ?? []) {
      if (!members.has(path.connectionName)) return
      if (!matchesTerminals(path, remaining.get(path.connectionName))) return
    }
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

/** Each new bank sees the previous carriers and both via rows. A failed
 * bank discards the whole tentative plan, leaving the original input intact. */
export function* planParallelBuses(
  input: SimpleRouteJson,
  { reserveAccess = false } = {},
): Generator<
  void,
  (RepairedBusDogbones & { preservedSurfaceAccess?: boolean }) | undefined
> {
  input = withGridMargin(input)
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
    if (reserveAccess && surface === "top") {
      const landing = yield* planArrayLanding(input)
      if (landing) return { ...landing, preservedSurfaceAccess: true }
    }
    const plan = yield* planBank({ input })
    if (plan) return plan
    return yield* spanPlan(input)
  }

  const widestFirst = requests
    .slice()
    .sort((a, b) => b.connections.length - a.connections.length)
  const canMoveRows = Boolean(
    input.defaultObstacleMargin &&
      requests.every(
        (r) => r.connections[0].pointsToConnect[0].layer === "top",
      ) &&
      input.minViaPadDiameter &&
      !input.traces?.length &&
      !input.pendingRoutingAccess?.length &&
      !input.differentialPairs?.length &&
      !input.allowedLayers &&
      !input.buses?.some((bus) => bus.allowedLayers),
  )
  if (canMoveRows) {
    if (reserveAccess && !BoardGrid.canSubdivide(input)) {
      const complete = yield* placeArrayFirst(input, widestFirst)
      if (complete) return complete
    }
    const dense = yield* planDense(input, widestFirst)
    if (dense) return dense
    const folded = yield* routeBallFold(input, widestFirst)
    if (folded) return folded
    const split = yield* routePackageRows(input, widestFirst)
    if (split) return split
    const corner = yield* planCorners(input, widestFirst)
    if (corner) return corner
    const taps = yield* planSharedPorts(input, widestFirst)
    if (taps) return taps
    const channels = yield* routeChannelBanks(input, widestFirst)
    if (channels) return channels
    const field = yield* planInterleavedBanks(input, widestFirst)
    if (field) return field
  }
  const attempts: BankAttempts = {
    firstPlans: new Map(),
    failedRows: new FailedSurfaceRows(),
  }
  const orders = Array.from(bankOrders(widestFirst))
  // A short, dense bank can occupy the only turning space for a wider
  // one. Reserve it first and project the wrapped bank onto the far edge.
  const dense = orders[1]?.[0]
  if (canMoveRows && dense && dense !== widestFirst[0]) {
    const plan = yield* planBank({ input: dense, reserveBanks: true })
    attempts.firstPlans.set(dense, plan)
    if (plan) {
      const facing = yield* retryFacingRows({
        input,
        requests: widestFirst,
        first: { request: dense, plan },
      })
      if (facing) return facing
    }
  }
  const first = yield* tryBankOrder({
    input,
    requests: requests.slice(),
    attempts,
  })
  if (first || input.traces?.length) return first
  // A blocked bank can cycle back to the front while another wide bank
  // remains last. Give the widest corridors first choice on that retry.
  const direct = yield* tryBankOrder({
    input,
    attempts,
    requests: widestFirst.slice(),
    reserveBanks: true,
  })
  if (direct) return direct

  // Defer blocked banks until we know which straight channels remain.
  const placed: PlacedBank[] = []
  let blockedSpan: SimpleRouteJson | undefined
  let alternative: PlacedBank[] = []
  const previous = new Map<SimpleRouteJson, PlacedBank>()
  let withoutWidest: PlacedBank[] = []
  for (const order of orders) {
    const banks = order === widestFirst ? placed : []
    const packed = yield* planBanksInOrder({
      input,
      requests: order,
      attempts,
      reserveBanks: true,
      deferBlocked: true,
      placed: banks,
    })
    if (!("blocked" in packed)) return packed
    if (banks === placed) blockedSpan = packed.blocked
    for (const bank of banks) {
      if (!previous.has(bank.request)) previous.set(bank.request, bank)
    }
    if (canMoveRows && banks === placed) {
      const columns = yield* routeInterlockingColumns({
        input,
        requests: widestFirst,
        original: placed,
      })
      if (columns) return columns
      const retry = yield* routeBlocked({
        input,
        requests: widestFirst,
        placed,
      })
      if (retry) return retry
      const adjacent = yield* routeAdjacentEdges({
        input,
        requests: widestFirst,
        original: placed,
      })
      if (adjacent) return adjacent
      const channel = planChannel({ requests: widestFirst, placed })
      if (channel) {
        const done = yield* finishRows({ input, ...channel, bounded: true })
        if (done) return done
      }
      const branches = yield* routeBranchRows({
        input,
        requests: widestFirst,
        placed,
      })
      if (branches) {
        const done = yield* finishRows({ input, ...branches, bounded: true })
        if (done) return done
      }
    }
    if (
      banks.length > withoutWidest.length &&
      !banks.some((b) => b.request === widestFirst[0])
    )
      withoutWidest = banks
    if (banks !== placed && banks.length >= alternative.length)
      alternative = banks
  }
  // If dropping the widest bank freed several others, keep that packing
  // and try passing the widest corridor under their escape rows.
  const widest = placed.find((b) => b.request === widestFirst[0])
  if (
    canMoveRows &&
    widest &&
    withoutWidest.length > placed.length &&
    requests.length - withoutWidest.length <= 2
  ) {
    const plan = yield* retryCrossing({
      input,
      widest,
      banks: withoutWidest,
      requests: widestFirst,
    })
    if (plan) return plan
  }
  if (placed.length) {
    const plan = yield* repackBanks({
      input,
      placed,
      requests: widestFirst,
      blockedSpan,
    })
    if (plan) return plan
  }
  // With one or two blocked banks, keep the best alternate packing.
  // Put the smaller bank back first, leaving the wide one room to turn.
  if (alternative.length && requests.length - alternative.length <= 2) {
    const packed = yield* repackBanks({
      input,
      placed: alternative,
      requests: widestFirst.toReversed(),
      allowTurn: true,
    })
    if (packed) return packed
  }
  if (!canMoveRows) return
  const split = yield* routeOpposingRows({
    input,
    requests: widestFirst,
    previous: [...previous.values()],
  })
  if (split) return yield* finishRows({ input, ...split })
  if (withoutWidest.length && withoutWidest[0].request !== dense) {
    const facing = yield* retryFacingRows({
      input,
      requests: widestFirst,
      first: withoutWidest[0],
    })
    if (facing) return facing
  }
  const corner = yield* routeOuterCorner({
    requests: widestFirst,
    previous,
    anchor: orders[1]?.[0] ?? widestFirst[0],
  })
  if (corner) return yield* finishRows({ input, ...corner, bounded: true })
}

function* retryFacingRows({
  input,
  requests,
  first,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  first: PlacedBank
}): Generator<void, RepairedBusDogbones | undefined> {
  const [widest, ...rest] = requests
  const placed = [first]
  const plan = yield* routeFacingRows(withCopper(widest, placed))
  if (!plan) return
  placed.push({ request: widest, plan })
  const pending = rest.filter((r) => r !== first.request)
  return yield* finishRows({ input, placed, pending, prioritize: true })
}

function* finishRows({
  rows,
  input,
  placed,
  pending,
  prioritize = false,
  bounded = false,
}: {
  input: SimpleRouteJson
  placed: PlacedBank[]
  pending: SimpleRouteJson[]
  rows?: ReadonlyMap<SimpleRouteJson, PlannedRow>
  prioritize?: boolean
  bounded?: boolean
}): Generator<void, RepairedBusDogbones | undefined> {
  let prioritized = !prioritize
  while (pending.length) {
    const request = pending.shift()!
    const board = withCopper(request, placed)
    const row = rows?.get(request)
    let next: RepairedBusDogbones | undefined
    if (row) next = yield* routePlannedRow(board, row)
    else next = yield* planBank({ input: board, reserveBanks: true, bounded })
    if (!next && !prioritized) {
      prioritizeCoveredPads({ pending, placed })
      prioritized = true
    }
    next ??= yield* spanPlan(board, "local")
    next ??= yield* spanPlan(board, "fromVia")
    if (!next) return
    placed.push({ request, plan: next })
  }
  return finishBanks(
    input,
    placed.map((b) => b.plan),
  )
}

function* retryCrossing({
  input,
  widest,
  banks,
  requests,
}: {
  input: SimpleRouteJson
  widest: PlacedBank
  banks: PlacedBank[]
  requests: SimpleRouteJson[]
}): Generator<void, RepairedBusDogbones | undefined> {
  // Use the widest corridor from one ordering and preserve all banks
  // from the other ordering that don't touch it.
  const fixed = bankCopper(widest)
  const ranked = banks
    .map((bank) => ({ bank, count: crossingCount(bank, fixed) }))
    .sort((a, b) => b.count - a.count)
  const moving = ranked.filter((b) => b.count > 0)
  if (!moving.length || moving[0].count < widest.request.connections.length)
    return
  const placed = banks.filter((b) => !moving.some((m) => m.bank === b))
  placed.push(widest)
  const pending = requests.filter(
    (r) => r !== widest.request && !banks.some((b) => b.request === r),
  )
  for (const request of [...moving.map((m) => m.bank.request), ...pending]) {
    const traces = sharedPadTraces({
      request,
      connections: placed.flatMap((b) => b.request.connections),
      traces: placed.flatMap((b) => [...b.plan.traces, ...b.plan.escapes]),
    })
    const board = { ...request, traces }
    const old = moving.find((m) => m.bank.request === request)
    let plan: RepairedBusDogbones | undefined
    if (old && old.count >= request.connections.length) {
      plan = yield* relocateBusRow({
        input: board,
        previous: old.bank.plan,
        acrossBank: widest.plan,
      })
    }
    plan ??= yield* planBank({ input: board, reserveBanks: true })
    plan ??= yield* spanPlan(board)
    plan ??= yield* spanPlan(board, "fromVia")
    if (!plan) return
    placed.push({ request, plan })
  }
  return finishBanks(
    input,
    placed.map((b) => b.plan),
  )
}

function* planSharedPorts(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const edge = sharedEdge(requests)
  if (!edge) return
  const original = yield* planBank({
    input: edge.taps[0].bank.input,
    reserveBanks: true,
  })
  if (!original) return
  const others = requests.filter(
    (r) => !edge.taps.some((t) => t.bank.input === r),
  )
  for (const seed of sharedPortPlans({ input, edge, original })) {
    if (!seed) {
      yield
      continue
    }
    if (!others.length) return seed
    const complete = yield* planBanksInOrder({
      input,
      requests: others,
      reserveBanks: true,
      seed,
    })
    if ("blocked" in complete) continue
    const checked = finishBanks(input, [complete])
    if (checked) return checked
  }
}

// Reserve the most constrained package before the other bus corridors.
// Keep the full board in view for both routing and final validation.
function* placeArrayFirst(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  for (const request of requests) {
    const seed = yield* planArrayLanding(request, requests)
    if (!seed) continue
    const placedNames = new Set(seed.traces.map((t) => t.connection_name))
    const placed = yield* planBanksInOrder({
      input,
      requests: requests.filter((r) => !placedNames.has(r.connections[0].name)),
      seed,
      reserveBanks: true,
      deferBlocked: true,
    })
    if ("blocked" in placed) return
    return finishBanks(input, [placed])
  }
}

function* planInterleavedBanks(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const field = sharedField(requests)
  const group = field
    ? [field.inner.input, field.edge.input]
    : interleavedBanks(requests)
  if (!group) return
  const others = requests.filter((r) => !group.includes(r))
  const fieldInput = {
    ...input,
    buses: group.flatMap((b) => b.buses!),
    connections: group.flatMap((b) => b.connections),
  }
  let seed: RepairedBusDogbones | undefined
  if (field) seed = yield* routeSharedField({ input: fieldInput, field })
  else seed = yield* routeFieldBanks({ input: fieldInput, requests: group })
  if (!seed || !others.length) return seed
  // Keep the shared escape intact while trying the existing bank orders.
  // Give long wide corridors the first opportunity to pass the field.
  for (const order of Array.from(bankOrders(others)).reverse()) {
    const complete = yield* planBanksInOrder({
      input,
      requests: order,
      reserveBanks: true,
      deferBlocked: true,
      seed,
    })
    if ("blocked" in complete) continue
    const checked = finishBanks(input, [complete])
    if (checked) return checked
  }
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

interface BankAttempts {
  firstPlans: Map<SimpleRouteJson, RepairedBusDogbones | undefined>
  failedRows: FailedSurfaceRows
}

interface BankOrder {
  attempts?: BankAttempts
  seed?: RepairedBusDogbones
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

function* planBanksInOrder({
  input,
  attempts,
  requests,
  reserveBanks,
  deferBlocked,
  seed,
  placed,
}: BankOrder): Generator<
  void,
  RepairedBusDogbones | { blocked: SimpleRouteJson }
> {
  const escapes: Trace[] = seed?.escapes.slice() ?? []
  const traces: Trace[] = seed?.traces.slice() ?? []
  const connections: Connection[] = seed?.input.connections.slice() ?? []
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
    // Without earlier copper, the same request has the same search in every
    // order. Remember failed attempts too. Existing traces require a new plan.
    const cache =
      inputForBank.traces.length === 0 ? attempts?.firstPlans : undefined
    let plan = cache?.get(request)
    if (!cache?.has(request)) {
      plan = yield* planBank({
        input: inputForBank,
        reserveBanks,
        failedRows: attempts?.failedRows,
      })
      cache?.set(request, plan)
    }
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
    if (!plan) return
    next.push({ request: current, plan })
  }
  return next
}

function* fitBank({
  request,
  placed,
  spanFailed,
}: {
  request: SimpleRouteJson
  placed: PlacedBank[]
  spanFailed: boolean
}): Generator<void, PlacedBank[] | undefined> {
  const input = withCopper(request, placed)
  let plan = yield* planBank({ input, reserveBanks: true, retry: "shared" })
  if (!spanFailed) plan ??= yield* spanPlan(input)
  plan ??= yield* spanPlan(input, "fromVia")
  if (plan) return [...placed, { request, plan }]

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
  blockedSpan,
  allowTurn = false,
  input,
  placed,
  requests,
}: {
  input: SimpleRouteJson
  placed: PlacedBank[]
  requests: SimpleRouteJson[]
  blockedSpan?: SimpleRouteJson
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
      // Only the first deferred bank sees the same copper as the earlier
      // span attempt. Inserting any bank invalidates that result.
      next = yield* fitBank({
        request,
        placed,
        spanFailed: request === blockedSpan,
      })
      blockedSpan = undefined
    }
    if (!next && !allowTurn) {
      next = yield* retrySharedLanding({ request, placed, input, pending })
      if (next) pending.length = 0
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

// An earlier branch on the same port may consume its only usable exit.
// Keep each alternative until both sets of aligned drills have a route.
function* retrySharedSpan({
  request,
  placed,
}: {
  request: SimpleRouteJson
  placed: PlacedBank[]
}): Generator<void, PlacedBank[] | undefined> {
  const neighbor = placed.find(
    (b) => sharedPortCount(request, placedPorts([b])) > 0,
  )
  if (!neighbor || neighbor.request.buses?.length !== 1) return
  const fixed = placed.filter((b) => b !== neighbor)
  for (const plan of spanPlans(
    withCopper(neighbor.request, fixed),
    "initial",
  )) {
    yield
    if (!plan) continue
    const next = [...fixed, { request: neighbor.request, plan }]
    const incoming = yield* spanPlan(withCopper(request, next))
    if (incoming) return [...next, { request, plan: incoming }]
  }
}

function* planCorners(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const field = sharedCorners(requests)
  if (!field) return
  const seed = yield* routeCornerBanks(input, field)
  if (!seed) return
  const owners = new Set(
    [field.cross, field.through, ...field.taps].map((b) => b.input),
  )
  const others = requests.filter((r) => !owners.has(r))
  if (!others.length) return seed
  const placed: PlacedBank[] = []
  const complete = yield* planBanksInOrder({
    input,
    requests: others,
    seed,
    placed,
    reserveBanks: true,
    deferBlocked: true,
  })
  if (!("blocked" in complete)) return finishBanks(input, [complete])
  if (placed.length + 1 !== others.length) return
  const request = complete.blocked
  const bundle = {
    ...input,
    buses: Array.from(owners).flatMap((r) => r.buses!),
    connections: Array.from(owners).flatMap((r) => r.connections),
  }
  const retry = yield* retrySharedSpan({
    request,
    placed: [{ request: bundle, plan: seed }, ...placed],
  })
  if (retry)
    return finishBanks(
      input,
      retry.map((b) => b.plan),
    )
}
