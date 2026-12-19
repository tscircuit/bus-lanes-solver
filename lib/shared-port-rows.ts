import { sharedPadTraces } from "./assemble-bank"
import { extendFieldRow } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { padExit } from "./project-bus-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { getBankContext } from "./route-bus-bank"
import { finishBanks } from "./route-field-banks"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import { turnClearance } from "./turned-bus-runs"
import type { Point, SimpleRouteJson, Terminal } from "./types"

interface Tap {
  bank: BankContext
  indices: number[]
  source: Point
}

interface Edge {
  pads: Terminal[]
  along: keyof Point
  taps: Tap[]
  pitch: number
}

function tapOnEdge(
  request: SimpleRouteJson,
  pads: Terminal[],
): Tap | undefined {
  if (request.connections.length > pads.length) return
  const first = request.connections[0].pointsToConnect[1]
  if (!pads.some((p) => p.pcb_port_id === first.pcb_port_id)) return
  const bank = getBankContext(request)
  if (!bank) return
  const pins = bank.pins.map(({ connection }) => ({
    connection,
    from: connection.pointsToConnect[0],
    to: connection.pointsToConnect[1],
  }))
  const indices = pins.map(({ to }) =>
    pads.findIndex(
      (p) => p.pcb_port_id === to.pcb_port_id && distance(p, to) < 1e-6,
    ),
  )
  if (indices.includes(-1)) return
  const stride = indices[1] - indices[0]
  if (
    Math.abs(stride) !== 1 ||
    indices.some((n, i) => n !== indices[0] + stride * i)
  )
    return
  return {
    bank: { ...bank, pins },
    indices,
    source: meanPoint(pins.map((p) => p.from)),
  }
}

// A common edge is identified by actual shared ports. Merely being
// collinear does not grant a different net access to an existing branch.
export function sharedEdge(requests: SimpleRouteJson[]): Edge | undefined {
  for (const widest of requests) {
    const connection = widest.connections[0]
    const pads = widest.connections.map((c) => c.pointsToConnect[1])
    const ports = new Set(pads.map((p) => p.pcb_port_id))
    if (ports.has(undefined) || ports.size !== pads.length) continue
    const exit = padExit(widest, { connection, terminal: pads[0] })
    if (!exit) continue
    const along = exit.axis
    if (pads.some((p) => Math.abs(p[along] - pads[0][along]) > 1e-6)) continue
    const across = along === "x" ? "y" : "x"
    pads.sort((a, b) => a[across] - b[across])
    const taps: Tap[] = []
    for (const request of requests) {
      const tap = tapOnEdge(request, pads)
      if (tap) taps.push(tap)
    }
    if (taps.length < 3 || taps[0].bank.input !== widest) continue
    const pitch = taps[0].bank.pitch
    if (taps.some((t) => t.bank.pitch !== pitch)) continue
    return { taps, pads, along, pitch }
  }
}

interface Station extends Tap {
  sites: Point[]
}

// Leave room for each bus to turn off the shared surface approaches.
// Disjoint subsets can use the same cross section.
function stations(edge: Edge, spread: boolean): Station[] {
  const { pads, along, taps, pitch } = edge
  const across = along === "x" ? "y" : "x"
  const origin = meanPoint(pads)
  const inward = taps
    .slice()
    .sort(
      (a, b) =>
        Math.abs(b.source[along] - origin[along]) -
        Math.abs(a.source[along] - origin[along]),
    )[0]
  const direction = Math.sign(origin[along] - inward.source[along])
  const order = [inward, ...taps.filter((t) => t !== inward)]
  const width = inward.bank.width
  const snap = (v: number) => +(Math.round(v / width) * width).toFixed(6)
  const occupied = new Set<number>()
  const rows: Station[] = []
  let reach = 2 * pitch + 2 * width
  for (const tap of order) {
    if (tap.indices.some((i) => occupied.has(i))) {
      const previous = rows.at(-1)!.bank
      const radius = ((previous.pins.length - 1) * pitch) / 2
      reach += radius + 3 * turnClearance(previous) + pitch
      occupied.clear()
    }
    const offset = tap === inward ? -4 * pitch : reach
    const slots = tap.indices.map((index) => {
      const site = { ...origin }
      site[along] = snap(snap(origin[along]) + direction * offset)
      site[across] = snap(
        origin[across] + (index - (pads.length - 1) / 2) * pitch,
      )
      return site
    })
    if (tap !== inward) {
      for (const id of tap.indices) occupied.add(id)
    }
    rows.push({ ...tap, sites: slots })
  }
  if (spread) {
    for (const [i, row] of rows.entries()) {
      if (row.sites[0][along] !== rows[i + 1]?.sites[0][along]) continue
      const shift =
        Math.sign(row.source[across] - origin[across]) *
        pitch *
        row.sites.length
      for (const p of row.sites) p[across] = snap(p[across] + shift)
    }
  }
  return rows
}

function connectorLaunch(
  bank: BankContext,
  original: RepairedBusDogbones,
): Point[][] | undefined {
  const paths: Point[][] = []
  for (const pin of bank.pins) {
    const escape = original.escapes.find(
      (e) =>
        e.connection_name === pin.connection.name &&
        distance(e.route[0], pin.from) < 1e-6,
    )
    if (!escape) return
    paths.push(escape.route.slice(0, -2))
  }
  return paths
}

function* connectRows({
  rows,
  paths,
  original,
}: {
  rows: Station[]
  paths: Point[][]
  original: RepairedBusDogbones
}): Generator<void, RepairedBusDogbones[] | undefined> {
  const plans: RepairedBusDogbones[] = []
  let offset = 0
  const connections: SimpleRouteJson["connections"] = []
  for (const row of rows) {
    const request = row.bank.input
    const traces = sharedPadTraces({
      request,
      connections,
      traces: plans.flatMap((p) => [...p.traces, ...p.escapes]),
    })
    const context = getBankContext({ ...request, traces })
    if (!context) return
    const bank = { ...context, pins: row.bank.pins }
    const plan = yield* extendFieldRow({
      bank,
      sites: row.sites,
      approaches: paths.slice(offset, offset + bank.pins.length),
      reserved: rows.filter((other) => other !== row).flatMap((r) => r.sites),
      bend: true,
      launch: connectorLaunch(bank, original),
    })
    if (!plan) return
    plans.push(plan)
    connections.push(...request.connections)
    offset += bank.pins.length
  }
  return plans
}

export function* sharedPortPlans({
  input,
  edge,
  original,
}: {
  input: SimpleRouteJson
  edge: Edge
  original: RepairedBusDogbones
}): Generator<void | RepairedBusDogbones> {
  const group = {
    ...input,
    buses: edge.taps.flatMap((t) => t.bank.input.buses!),
    connections: edge.taps.flatMap((t) => t.bank.input.connections),
  }
  const state = siteSearch({
    input: group,
    pads: edge.pads,
    margin: edge.pitch * edge.pads.length * edge.taps.length + 3 * edge.pitch,
  })
  if (!state) return
  for (const spread of [true, false]) {
    const rows = stations(edge, spread)
    const paths = yield* routeSites({
      state,
      sites: rows.flatMap((r) => r.sites),
      padIndices: rows.flatMap((r) => r.indices),
      trial: { passes: 135, conflicts: Infinity, dense: true },
      expansions: 6750000,
    })
    if (!paths) continue
    const plans = yield* connectRows({ rows, paths, original })
    if (!plans) continue
    const plan = finishBanks(group, plans)
    if (plan) yield plan
  }
}
