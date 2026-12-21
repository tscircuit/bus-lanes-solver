import { routeSites } from "../route-site-row"
import type { Point, SiteSearch } from "./model"

// Turn the row by one bundle width and keep the long approach parallel.
// Negotiate only the short fan from the pads to the ends of those lines.
export function* bridgeLanding({
  state,
  sites,
}: {
  state: SiteSearch
  sites: Point[]
}): Generator<void, Point[][] | undefined> {
  if (sites.length < 2) return
  const { grid } = state.search
  const { step, clearance } = grid
  const pitch = step * Math.ceil((step + clearance) / step - 1e-6)
  const gap = sites[1].y - sites[0].y
  if (gap <= 0) return
  const width = (sites.length - 1) * pitch
  if (width < gap + pitch) return

  const left = sites[0].x - pitch
  const firstDrill = sites[0].y + width
  // Leave room for the pads to fan out at 45 degrees, plus the row
  // and one drill pitch for the turn. Align the cut with the via grid.
  const top = Math.max(...state.pads.map((p) => p.y + Math.abs(p.x - left)))
  const room = top + sites.length * pitch + gap
  const y = firstDrill - Math.floor((firstDrill - room) / gap) * gap
  if (y >= firstDrill - gap) return

  const gates = sites.map((_, i) => ({ x: left + i * pitch, y }))
  const wireOnly = new Set(gates.map((p) => grid.cell(p)))
  for (const cell of wireOnly) {
    if (cell < 0 || cell >= grid.area || state.fixed[cell]) return
  }

  // Search up to the cut without changing the reservations for later trials.
  const fixed = state.fixed.slice()
  // Allow entry only from below so the join cannot turn by 90 degrees.
  const cut = grid.y(grid.cell(gates[0])) * grid.width
  fixed.fill(-1, cut, grid.area)
  for (const cell of wireOnly) fixed[cell] = 0
  const approach = yield* routeSites({
    state: { ...state, fixed },
    sites: gates,
    wireOnly,
    trial: { dense: false, rotate: 0, conflicts: Infinity, passes: 48 },
    expansions: grid.area,
  })
  if (!approach) return
  return approach.map((path, i) => {
    const x = gates[i].x
    const end = { x: sites[i].x - width, y: sites[i].y + width }
    return [...path, { x, y: end.y - gap }, { x: x - gap, y: end.y }, end]
  })
}
