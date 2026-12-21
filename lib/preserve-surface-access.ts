import { BoardGrid } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import type { Tree } from "./board-branches/connection-trees"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { distance, pointSegmentDistanceToPoints } from "./geometry"
import { preserveArrayAccess } from "./preserve-array-access"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import {
  reserveAccessWindow,
  surfaceAccessWindows,
} from "./surface-access-window"
import {
  applyApproaches,
  getContacts,
  hasExit,
  surfaceTree,
} from "./surface-approaches"
import type { Point, SimpleRouteJson, Trace } from "./types"

function approachesPad({
  trace,
  points,
  margin,
}: {
  trace: Trace
  points: Point[]
  margin: number
}): boolean {
  for (let i = 1; i < trace.route.length; i++) {
    const a = trace.route[i - 1]
    const b = trace.route[i]
    if (b.route_type === "via") break
    if (points.some((p) => pointSegmentDistanceToPoints(p, a, b) <= margin))
      return true
  }
  return false
}

// Reserve access only around trapped pads. The temporary paths are never
// emitted. The opposite-layer carriers and both via rows remain unchanged.
export function* preserveSurfaceAccess(
  input: SimpleRouteJson,
  plan: RepairedBusDogbones,
): Generator<void, boolean> {
  if (!plan.escapes.length) return true
  const grid = new BoardGrid({ ...plan.input, obstacles: input.obstacles })
  const contacts = getContacts(input, grid)
  if (!contacts.pending.length) return true
  grid.reset(contacts.padOwners, true)
  for (const trace of plan.traces)
    grid.reserveTrace(trace, contacts.owner(trace))
  const carriers = grid.blocked.slice()
  if (!(yield* planAccess({ input, plan, grid, contacts, windows: [] })))
    return false

  // The carrier never moved. Check for packages still covered on the
  // opposite layer after opening the individually trapped pads.
  grid.blocked.set(carriers)
  const windows = surfaceAccessWindows({
    grid,
    pending: new Set(contacts.pending.map((p) => p.start)),
    traces: plan.escapes,
  })
  if (!windows.length) return true
  grid.relaxedPads = true
  grid.reset(contacts.padOwners, true)
  for (const trace of plan.traces)
    grid.reserveTrace(trace, contacts.owner(trace))
  return yield* planAccess({ input, plan, grid, contacts, windows })
}

function* planAccess({
  input,
  plan,
  grid,
  contacts,
  windows,
}: {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  grid: BoardGrid
  contacts: ReturnType<typeof getContacts>
  windows: ReturnType<typeof surfaceAccessWindows>
}): Generator<void, boolean> {
  const { pending, owner } = contacts
  const carriers = grid.blocked.slice()
  for (const trace of plan.escapes) grid.reserveTrace(trace, owner(trace))
  const trapped = pending.filter((pad) => !hasExit(grid, pad))
  if (!trapped.length && !windows.length) return true

  const trappedCells = new Set(trapped.map((t) => t.start))
  const ball = input.obstacles.find(
    (p) =>
      p.shape === "circle" &&
      p.componentId &&
      trappedCells.has(grid.cell(p.center)),
  )
  if (
    ball?.componentId &&
    (yield* preserveArrayAccess({ input, plan, componentId: ball.componentId }))
  )
    return true
  const points = trapped.map(({ start }) => grid.point(start))
  for (const window of windows) points.push(...window.pads)
  const moving = new Map<Trace, Tree>()
  // Keep the drill and its two neighboring pitches available for negotiation.
  const margin = (windows.length ? 4 : 3) * (grid.diameter + grid.clearance)
  grid.blocked.set(carriers)
  for (const trace of plan.escapes) {
    const id = owner(trace)
    if (!approachesPad({ trace, points, margin })) {
      grid.reserveTrace(trace, id)
      continue
    }
    const start = grid.cell(trace.route[0])
    const via = trace.route.at(-2)
    if (via?.route_type !== "via") return false
    const site = grid.cell(via)
    moving.set(trace, surfaceTree({ id, start }, site))
    grid.reserveTrace({ ...trace, route: trace.route.slice(-2) }, id)
  }
  // Clearing one side of a component must not seal off its neighbor.
  for (const w of windows) reserveAccessWindow(grid, w)
  const covered = new Set(
    windows.flatMap((w) => w.pads.map((p) => grid.cell(p))),
  )
  const affected = pending.filter(({ start }) => {
    if (covered.has(start)) return false
    const pad = grid.point(start)
    return points.some((p) => distance(p, pad) <= margin)
  })
  const trees = [...affected.map((pad) => surfaceTree(pad)), ...moving.values()]
  const solved = yield* negotiateSurface({
    trees,
    search: new BranchSearch(grid),
    reverse: false,
    trial: {
      passes: 150,
      conflicts: Infinity,
      rotate: 1,
      heuristic: windows.length ? 1.4 : 1.6,
      localRefresh: windows.length > 0,
    },
  })
  if (!solved) return false
  return applyApproaches({ input, plan, grid, moving })
}
