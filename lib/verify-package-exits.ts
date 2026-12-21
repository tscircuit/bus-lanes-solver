import { BranchSearch } from "./board-branches/branch-search"
import {
  ARRAY_ACCESS_PASSES,
  negotiateArrayAccess,
} from "./board-branches/negotiate-branches"
import { packageGrid } from "./board-branches/reserve-package-exits"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { getContacts, surfaceTree } from "./surface-approaches"
import type { SimpleRouteJson } from "./types"

// A grid cell can be too wide for a legal drill between two traces.
// Reserve all outstanding exits together against the actual bus copper.
// These paths are a feasibility check only. No ordinary net is emitted.
export function* verifyPackageExits({
  input,
  plan,
  componentId,
}: {
  input: SimpleRouteJson
  plan: RepairedBusDogbones
  componentId: string
}): Generator<void, boolean> {
  const pads = input.obstacles.filter(
    (p) => p.componentId === componentId && p.shape === "circle",
  )
  const grid = packageGrid(
    input,
    pads.map((p) => p.center),
  )
  if (!grid) return false
  const { padOwners, owner, pending } = getContacts(input, grid)
  grid.reset(padOwners, true)
  for (const t of [...plan.traces, ...plan.escapes])
    grid.reserveTrace(t, owner(t))
  const balls = new Set(pads.map((p) => grid.cell(p.center)))
  const trees = pending
    .filter((p) => balls.has(p.start))
    .map((p) => surfaceTree(p))
  if (!trees.length) return false
  const search = new BranchSearch(grid, { bidirectional: true })
  search.remainingExpansions = ARRAY_ACCESS_PASSES * grid.area
  return yield* negotiateArrayAccess({ search, trees, certify: true })
}
