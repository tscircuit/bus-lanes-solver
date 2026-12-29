import { row } from "./corner-rows"
import { packageBank } from "./route-bus-bank"
import { ballLattice } from "./shared-landing-candidates"
import { meanPoint } from "./route-site-row"
import type { EndGroup } from "./opposed-leads"
import type { SimpleRouteJson } from "./types"

// Escape a column of balls on the half-pitch grid. Use the channel
// between the two facing rows for traffic crossing the package.
export function columnRows(requests: SimpleRouteJson[]): EndGroup | undefined {
  const pins = requests.flatMap((r) =>
    r.connections.map((c) => c.pointsToConnect[1]),
  )
  const lattice = ballLattice(pins)
  if (!lattice) return
  const { pitch } = lattice
  const [left, right, back, outer] = requests.map(packageBank)
  if (!left || !right || !back || !outer || pitch < left.pitch) return
  const x = right.pins[0].to.x
  if (right.pins.some((p) => p.to.x !== x)) return
  const sx = Math.sign(outer.pins[0].to.x - x)
  const sy = Math.sign(right.pins.at(-1)!.to.y - right.pins[0].to.y)
  if (!sx || !sy || back.pins.some((p) => p.to.x !== x - sx * pitch)) return
  const a = meanPoint(left.pins.map((p) => p.from))
  if ((a.x - x) * sx >= 0) return
  const minX = Math.min(...pins.map((p) => p.x * sx)) * sx
  const ys = pins.map((p) => p.y)
  const mid = (Math.min(...ys) + Math.max(...ys)) / 2
  const first = row(left, "x", minX - 1.5 * sx * pitch, mid, -sy * pitch)
  const direct = row(
    right,
    "x",
    x + (sx * pitch) / 2,
    right.pins[0].to.y - (sy * pitch) / 2,
    sy * pitch,
  )
  const outerX = outer.pins[0].to.x + sx * (outer.pins.length - 0.5) * pitch
  const rim = row(outer, "x", outerX, direct.sites.at(-1)!.y, sy * pitch)
  const high = rim.sites.at(-1)!.y + sy * 2 * back.pins.length * pitch
  const reverse = row(back, "x", x - (sx * pitch) / 2, high, -sy * pitch)
  return {
    rows: [first, direct, reverse, rim],
    primary: [direct, rim, reverse],
    deferred: [first],
  }
}
