import { verifyPackageExits } from "./verify-package-exits"
import { BoardGrid, type Cell } from "./board-branches/board-grid"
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
  type Contact,
  applyApproaches,
  getContacts,
  exitSteps,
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
  const context = { input, plan, grid, contacts, carriers }
  const padsAccessible = yield* planAccess({ ...context, windows: [] })

  // A covered package can need a shared exit even when the individual
  // pad search could not open one. Keep its carrier and drills fixed.
  grid.blocked.set(carriers)
  const windows = surfaceAccessWindows({
    grid,
    pending: new Set(contacts.pending.map((p) => p.start)),
    traces: plan.escapes,
  })
  if (!windows.length) return padsAccessible
  grid.relaxedPads = true
  grid.reset(contacts.padOwners, true)
  for (const trace of plan.traces)
    grid.reserveTrace(trace, contacts.owner(trace))
  return yield* planAccess({
    ...context,
    carriers: grid.blocked.slice(),
    windows,
  })
}

interface AccessContext {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  grid: BoardGrid
  contacts: ReturnType<typeof getContacts>
  carriers: Int32Array
  windows: ReturnType<typeof surfaceAccessWindows>
}

function* planAccess(context: AccessContext): Generator<void, boolean> {
  const { plan, grid, contacts, carriers } = context
  const { pending, owner } = contacts
  const reopened = new Set<Cell>()
  let { windows } = context

  // A long approach can seal a different package well outside the repair
  // window. Recheck the whole surface, but never chase a cycle of blocked pads.
  while (true) {
    grid.blocked.set(carriers)
    for (const trace of plan.escapes) grid.reserveTrace(trace, owner(trace))
    const steps = pending.map((pad) => exitSteps(grid, pad))
    const trapped = pending.filter((_, i) => !Number.isFinite(steps[i]))
    if (!trapped.length && !windows.length) return true
    if (!windows.length && !BoardGrid.canSubdivide(grid.input)) {
      const componentId = trappedPackage(grid, trapped)
      if (
        componentId &&
        (yield* verifyPackageExits({ input: context.input, plan, componentId }))
      )
        return true
    }
    if (trapped.some(({ start }) => reopened.has(start))) return false
    for (const { start } of trapped) reopened.add(start)
    if (!(yield* openPads({ ...context, windows, steps, trapped })))
      return false
    windows = []
  }
}

function trappedPackage(
  grid: BoardGrid,
  trapped: Contact[],
): string | undefined {
  const positions = new Set(trapped.map((p) => p.start))
  const balls = grid.input.obstacles.filter(
    (p) => p.shape === "circle" && positions.has(grid.cell(p.center)),
  )
  if (balls.length !== positions.size) return
  const componentId = balls[0]?.componentId
  if (balls.every((p) => p.componentId === componentId)) return componentId
}

function* openPads({
  steps,
  trapped,
  ...context
}: AccessContext & { steps: number[]; trapped: Contact[] }): Generator<
  void,
  boolean
> {
  const { input, plan, grid, contacts, carriers, windows } = context
  const { pending, owner } = contacts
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
  const pitch = grid.diameter + grid.clearance
  if (windows.length)
    return yield* moveApproaches({
      ...context,
      trapped,
      margin: 4 * pitch,
      localRefresh: true,
    })
  if (yield* moveApproaches({ ...context, trapped, margin: 3 * pitch }))
    return true

  // Only widen a failed local repair. Compare the same drills with and
  // without their approaches to find neighbors competing for the opening.
  grid.blocked.set(carriers)
  for (const trace of plan.escapes) {
    grid.reserveTrace({ ...trace, route: trace.route.slice(-2) }, owner(trace))
  }
  const detour = (2 * pitch) / grid.step
  const affected = pending.filter((pad, i) => {
    if (!Number.isFinite(steps[i])) return true
    if (steps[i] <= detour) return false
    return steps[i] > exitSteps(grid, pad) + detour + 1e-6
  })
  const wider = { ...context, trapped: affected }
  if (yield* moveApproaches({ ...wider, margin: 5 * pitch })) return true
  return yield* moveApproaches({
    ...wider,
    margin: 7 * pitch,
    localRefresh: true,
  })
}

function* moveApproaches({
  input,
  plan,
  grid,
  contacts,
  carriers,
  windows,
  trapped,
  margin,
  localRefresh = false,
}: AccessContext & {
  trapped: Contact[]
  margin: number
  localRefresh?: boolean
}): Generator<void, boolean> {
  const { pending, owner } = contacts
  const points = trapped.map(({ start }) => grid.point(start))
  for (const window of windows) points.push(...window.pads)
  const moving = new Map<Trace, Tree>()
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
      heuristic: localRefresh ? 1.4 : 1.6,
      localRefresh,
    },
  })
  if (!solved) return false
  return applyApproaches({ input, plan, grid, moving })
}
