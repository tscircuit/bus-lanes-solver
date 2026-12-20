import { sharedPadTraces } from "./assemble-bank"
import { BoardGrid, type NetId } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import { surfacePath } from "./board-branches/branch-traces"
import type { Tree } from "./board-branches/connection-trees"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import {
  supportsGrid,
  validateBoardBranches,
} from "./board-branches/route-board-branches"
import { busLaneViolation } from "./bus-lane-violation"
import { distance, simplify } from "./geometry"
import { joinSignalEscapes } from "./join-signal-escapes"
import { padApproach } from "./multi-row-bank"
import { nearbyBanks, type PlacedBank } from "./nearby-banks"
import { makeEnd } from "./route-parallel-span"
import {
  ballLattice,
  type LandingChoice,
  landingChoices,
} from "./shared-landing-candidates"
import { adjacentLandings, rankedLandings } from "./shared-landing-layouts"
import type {
  ConnectionName,
  PcbPortId,
  SimpleRouteJson,
  Trace,
  Wire,
} from "./types"

function allBanksAreValid({
  input,
  placed,
}: {
  input: SimpleRouteJson
  placed: PlacedBank[]
}): boolean {
  const traces = placed.flatMap(({ plan }) =>
    plan.traces.map((t) =>
      joinSignalEscapes(
        t,
        plan.escapes.filter((e) => e.connection_name === t.connection_name),
      ),
    ),
  )
  if (
    traces.length !== input.connections.length ||
    busLaneViolation(input, traces)
  )
    return false
  return validateBoardBranches(input, traces)
}

function* connectLandings({
  choices,
  search,
  trial,
  owners,
}: {
  choices: LandingChoice[]
  search: BranchSearch
  trial: { passes: number; conflicts: number }
  owners: Map<ConnectionName, NetId>
}): Generator<void, PlacedBank[] | undefined> {
  const { grid } = search
  const groups = new Map<NetId, Tree>()
  // Two paths may end at the same physical pad. Their via sites remain distinct.
  const legs = new Map<Trace, { tree: Tree; index: number }>()
  for (const { links, plan } of choices) {
    for (const [i, { site, pad }] of links.entries()) {
      const escape = plan.escapes[2 * i + 1]
      const id = owners.get(escape.connection_name!)!
      grid.reserveTrace(plan.escapes[2 * i], id)
      if (distance(site, grid.point(grid.cell(site))) > 1e-6) return
      const end = makeEnd({
        grid,
        site: grid.cell(site),
        pad,
        fromVia: choices.length > 2,
        id,
      })
      const tree = groups.get(id) ?? end
      if (tree !== end) {
        tree.separateEnds = true
        tree.branches.push(end.branches[0])
      }
      groups.set(id, tree)
      legs.set(escape, { tree, index: tree.branches.length - 1 })
    }
  }
  const pair = choices.length === 2
  // Screen many alternate layouts cheaply before giving the best ones
  // the full surface negotiation budget.
  let expansionLimit = 1_250_000
  if (pair) expansionLimit = 1_750_000
  else if (trial.passes <= 24) expansionLimit = 300_000
  const trees = [...groups.values()]
  if (pair) trees.reverse()
  if (
    !(yield* negotiateSurface({
      trees,
      search,
      reverse: pair,
      trial,
      expansionLimit,
    }))
  )
    return
  const result: PlacedBank[] = []
  for (const { request, plan, links } of choices) {
    const escapes = plan.escapes.slice()
    for (const [i, { pad }] of links.entries()) {
      const escape = escapes[2 * i + 1]
      const { tree, index } = legs.get(escape)!
      const route = tree.routes[index].path
      const approach = surfacePath(grid, pair ? route : route.toReversed())
      const points = simplify(padApproach(approach, pad))
      const wire = escape.route[0] as Wire
      escapes[2 * i + 1] = {
        ...escape,
        route: [
          ...points.map((p) => ({ ...wire, x: p.x, y: p.y })),
          ...escape.route.slice(-2),
        ],
      }
    }
    result.push({ request, plan: { ...plan, escapes } })
  }
  return result
}

// A blocked bank can share a ball grid with a previously completed bank.
// Keep each trunk intact during the surface search. The final check also
// includes the banks outside the search window.
export function* retrySharedLanding({
  request,
  input,
  placed,
}: {
  request: SimpleRouteJson
  input: SimpleRouteJson
  placed: PlacedBank[]
}): Generator<void, PlacedBank[] | undefined> {
  if (
    placed.length + 1 !== input.buses?.length ||
    !input.minViaPadDiameter ||
    !input.defaultObstacleMargin
  )
    return
  const targets = request.connections.map((c) => c.pointsToConnect[1])
  const radius = 8 * input.minViaPadDiameter
  const near = [...nearbyBanks({ request, placed })].at(-1) ?? []
  const moving = near
    .slice(0, 2)
    .filter((b) =>
      b.request.connections.some((c) =>
        targets.some((p) => distance(c.pointsToConnect[1], p) < radius),
      ),
    )
  if (!moving.length) return
  const fixed = placed.filter((b) => !moving.includes(b))
  const group = [request, ...moving.map((b) => b.request)]
  const pads = group.flatMap((r) =>
    r.connections.map((c) => c.pointsToConnect[1]),
  )
  const lattice = ballLattice(pads)
  if (
    !lattice ||
    lattice.pitch < input.minViaPadDiameter + input.defaultObstacleMargin
  )
    return
  const center = {
    x: Math.round(pads.reduce((s, p) => s + p.x, 0) / pads.length),
    y: Math.round(pads.reduce((s, p) => s + p.y, 0) / pads.length),
  }
  const reach = Math.ceil(
    Math.max(...pads.map((p) => distance(p, center))) + 10 * lattice.pitch,
  )
  if (reach / input.minTraceWidth > 180 || pads.some((p) => p.layer !== "top"))
    return
  const bounds = {
    minX: center.x - reach,
    minY: center.y - reach,
    maxX: center.x + reach,
    maxY: center.y + reach,
  }
  if (!supportsGrid(input, bounds)) return
  const grid = new BoardGrid({ ...input, bounds })
  const owners = new Map<ConnectionName, NetId>()
  const ports = new Map<PcbPortId, NetId>()
  for (const c of group.flatMap((g) => g.connections)) {
    const id =
      c.pointsToConnect.map((p) => ports.get(p.pcb_port_id!)).find(Boolean) ??
      owners.size + 1
    owners.set(c.name, id)
    for (const p of c.pointsToConnect)
      if (p.pcb_port_id) ports.set(p.pcb_port_id, id)
  }
  grid.reset(
    input.obstacles.map(
      (o) => o.connectedTo.map((id) => ports.get(id)).find(Boolean) ?? -1,
    ),
    true,
  )
  const traces = fixed.flatMap((b) => [...b.plan.traces, ...b.plan.escapes])
  for (const t of traces) grid.reserveTrace(t, -1)
  const blocked = grid.blocked.slice()
  const search = new BranchSearch(grid)
  const pools: LandingChoice[][] = []
  for (const bank of group) {
    const existing = sharedPadTraces({
      request: bank,
      connections: fixed.flatMap((b) => b.request.connections),
      traces,
    })
    const options = yield* landingChoices({
      input: { ...bank, traces: existing },
      request: bank,
      lattice,
      aligned: bank === request,
    })
    if (!options.length) return
    pools.push(options)
  }
  if (pools.length === 2) {
    const layouts = yield* adjacentLandings(pools)
    for (const { choices } of layouts) {
      const trial = { passes: 82, conflicts: Infinity }
      grid.blocked.set(blocked)
      const solved = yield* connectLandings({ choices, trial, search, owners })
      if (solved && allBanksAreValid({ input, placed: [...fixed, ...solved] }))
        return [...fixed, ...solved]
    }
    return
  }
  // Screen distinct pairs of neighboring trunks first. Revisit the open
  // bank's position only for the layouts with the fewest conflicts.
  const layouts = yield* rankedLandings(pools)
  const scores = []
  for (const layout of layouts) {
    const trial = { passes: 24, conflicts: Infinity }
    grid.blocked.set(blocked)
    const solved = yield* connectLandings({
      choices: layout[0].choices,
      trial,
      search,
      owners,
    })
    if (solved && allBanksAreValid({ input, placed: [...fixed, ...solved] }))
      return [...fixed, ...solved]
    scores.push({ layout, score: trial.conflicts })
  }
  const shortlist = scores.sort((a, b) => a.score - b.score).slice(0, 4)
  for (const { layout } of shortlist) {
    for (const { choices } of layout) {
      grid.blocked.set(blocked)
      const trial = { passes: 65, conflicts: Infinity }
      const solved = yield* connectLandings({ choices, trial, search, owners })
      if (solved && allBanksAreValid({ input, placed: [...fixed, ...solved] }))
        return [...fixed, ...solved]
    }
  }
}
