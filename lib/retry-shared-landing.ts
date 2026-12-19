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
import {
  adjacentLandings,
  cost,
  rankedLandings,
} from "./shared-landing-layouts"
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

interface SurfaceBudget {
  passes: number
  expansions: number
  fromPads: boolean
}

interface SurfaceTrial extends SurfaceBudget {
  conflicts: number
}

// Bound both the number of negotiation passes and the work per layout.
// Reserve the larger search for the most promising via rows.
const moveOne = {
  screen: { passes: 24, expansions: 300_000, fromPads: false },
  route: { passes: 65, expansions: 1_250_000, fromPads: false },
  layouts: 4,
  alternatives: 20,
}
const moveTwo = {
  screen: { passes: 24, expansions: 600_000, fromPads: true },
  route: { passes: 100, expansions: 5_000_000, fromPads: true },
  layouts: 2,
  alternatives: 6,
}

function* connectLandings({
  choices,
  search,
  trial,
  owners,
}: {
  choices: LandingChoice[]
  search: BranchSearch
  trial: SurfaceTrial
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
        fromVia: !trial.fromPads,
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
  const fromPads = trial.fromPads
  const trees = [...groups.values()]
  if (fromPads) trees.reverse()
  if (
    !(yield* negotiateSurface({
      trees,
      search,
      reverse: fromPads,
      trial,
      expansionLimit: trial.expansions,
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
      const approach = surfacePath(grid, fromPads ? route : route.toReversed())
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

function* tryLayout(
  { choices, trial }: { choices: LandingChoice[]; trial: SurfaceTrial },
  {
    search,
    blocked,
    owners,
    input,
    fixed,
  }: {
    search: BranchSearch
    blocked: BoardGrid["blocked"]
    owners: Map<ConnectionName, NetId>
    input: SimpleRouteJson
    fixed: PlacedBank[]
  },
): Generator<void, PlacedBank[] | undefined> {
  search.grid.blocked.set(blocked)
  const solved = yield* connectLandings({ choices, trial, search, owners })
  if (!solved) return
  const placed = [...fixed, ...solved]
  if (allBanksAreValid({ input, placed })) return placed
}

// A blocked bank can share a ball grid with a previously completed bank.
// Keep each trunk intact during the surface search. The final check also
// includes the banks outside the search window.
export function* retrySharedLanding({
  request,
  input,
  placed,
  pending = [],
}: {
  request: SimpleRouteJson
  input: SimpleRouteJson
  placed: PlacedBank[]
  pending?: SimpleRouteJson[]
}): Generator<void, PlacedBank[] | undefined> {
  if (
    pending.length > 1 ||
    placed.length + pending.length + 1 !== input.buses?.length ||
    !input.minViaPadDiameter ||
    !input.defaultObstacleMargin
  )
    return
  const targets = [request, ...pending]
    .flatMap((r) => r.connections)
    .map((c) => c.pointsToConnect[1])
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
  const open = [request, ...pending]
  if (pending.length && moving.length !== 1) return
  open.sort((a, b) => a.connections.length - b.connections.length)
  const group = [...open, ...moving.map((b) => b.request)]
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
  const twoOpen = pending.length === 1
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
      aligned: bank === open[0],
      staggeredLanding: twoOpen,
    })
    if (!options.length) return
    pools.push(options)
  }
  const context = { blocked, search, owners, input, fixed }
  if (pools.length === 2) {
    const layouts = yield* adjacentLandings(pools)
    for (const { choices } of layouts) {
      const trial = {
        passes: 82,
        expansions: 1_750_000,
        fromPads: true,
        conflicts: Infinity,
      }
      const plan = yield* tryLayout({ choices, trial }, context)
      if (plan) return plan
    }
    return
  }

  // Score each pair of neighboring trunks once. Explore different positions
  // of the open bank only for the pairs with the fewest surface conflicts.
  const budget = twoOpen ? moveTwo : moveOne
  const layouts = yield* rankedLandings(pools, twoOpen)
  const scores = []
  for (const layout of layouts) {
    const trial = { ...budget.screen, conflicts: Infinity }
    const plan = yield* tryLayout(
      { choices: layout[0].choices, trial },
      context,
    )
    if (plan) return plan
    scores.push({ layout, score: trial.conflicts })
  }

  const shortlist = scores
    .sort((a, b) => a.score - b.score)
    .slice(0, budget.layouts)
  let closest: LandingChoice[] | undefined
  let conflicts = Infinity
  for (const { layout } of shortlist) {
    for (const { choices } of layout.slice(0, budget.alternatives)) {
      const trial = { ...budget.route, conflicts: Infinity }
      const plan = yield* tryLayout({ choices, trial }, context)
      if (plan) return plan
      if (trial.conflicts >= conflicts) continue
      conflicts = trial.conflicts
      closest = choices
    }
  }

  // Keep the two incoming rows in place while shifting the existing row.
  if (!twoOpen || !closest) return
  const [left, right, refine] = closest
  const bank = refine.request
  const existing = sharedPadTraces({
    request: bank,
    connections: fixed.flatMap((b) => b.request.connections),
    traces,
  })
  const options = yield* landingChoices({
    request: bank,
    input: { ...bank, traces: existing },
    lattice,
    aligned: false,
    staggeredLanding: true,
    refine,
  })
  for (const replacement of options) {
    if (!Number.isFinite(cost(left, replacement) + cost(right, replacement)))
      continue
    const choices = [left, right, replacement]
    const trial = {
      passes: 90,
      conflicts: Infinity,
      fromPads: true,
      expansions: 2_400_000,
    }
    const plan = yield* tryLayout({ choices, trial }, context)
    if (plan) return plan
  }
}
