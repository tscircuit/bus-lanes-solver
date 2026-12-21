import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { packageBank } from "./route-bus-bank"
import { meanPoint } from "./route-site-row"
import { padExit } from "./project-bus-bank"
import type { SimpleRouteJson, Point, Terminal } from "./types"

interface WrappedEdge {
  bank: BankContext
  side: keyof Point
  corner: Point
  ports: Terminal[]
  reach: number
}

// A bank wrapping a package corner occupies two perpendicular pad rows.
function wrappedEdge(request: SimpleRouteJson): WrappedEdge | undefined {
  const bank = packageBank(request)
  if (!bank) return
  const corner: Point = { x: NaN, y: NaN }
  const count = { x: 0, y: 0 }
  let reach = 0
  const ports: Terminal[] = []
  for (const { connection, to } of bank.pins) {
    if (!to.pcb_port_id) return
    const exit = padExit(request, { connection, terminal: to })
    if (!exit) return
    const { axis } = exit
    if (count[axis] && Math.abs(corner[axis] - to[axis]) > 1e-6) return
    corner[axis] = to[axis]
    count[axis]++
    reach = Math.max(exit.reach, reach)
    ports.push(to)
  }
  if (!count.x || !count.y) return
  const side = count.x > count.y ? "x" : "y"
  return { bank, side, corner, ports, reach }
}

export interface CornerField {
  cross: BankContext
  through: BankContext
  taps: BankContext[]
  side: keyof Point
  along: keyof Point
  low: Point
  high: Point
  reach: number
}

function hasPort(bank: WrappedEdge, p: Terminal): boolean {
  return bank.ports.some(
    (q) => q.pcb_port_id === p.pcb_port_id && distance(p, q) < 1e-6,
  )
}

function cornerField(
  requests: SimpleRouteJson[],
  cross: WrappedEdge,
  through: WrappedEdge,
): CornerField | undefined {
  const side = cross.side
  const along = through.side
  if (side === along || cross.corner[side] !== through.corner[side]) return
  if (!cross.ports.some((p) => hasPort(through, p))) return
  const high = through.corner
  const low = { ...cross.corner }
  const span = high[along] - low[along]
  if (!span) return
  const inner = through.ports.find((p) => p[side] !== high[side])
  if (!inner) return
  const toward = Math.sign(high[side] - inner[side])
  const taps: BankContext[] = []
  for (const request of requests) {
    if (request === cross.bank.input || request === through.bank.input) continue
    const connection = request.connections[0]
    const to = connection.pointsToConnect[1]
    if (
      (to[along] - low[along]) / span < 0 ||
      (to[along] - low[along]) / span > 1
    )
      continue
    if (
      (high[side] - to[side]) * toward < 0 ||
      Math.abs(high[side] - to[side]) > Math.abs(span) + cross.reach
    )
      continue
    const exit = padExit(request, { connection, terminal: to })
    if (!exit) continue
    const axis = exit.axis
    if (
      !request.connections.every((c) => c.pointsToConnect[1][axis] === to[axis])
    )
      continue
    const bank = packageBank(request)
    if (!bank) return
    if (axis === along) {
      if (
        to[along] !== high[along] ||
        bank.pins.some((p) => !hasPort(through, p.to))
      )
        return
    } else if (to[side] !== high[side]) {
      if (low[side] !== high[side] && low[side] !== to[side]) return
      low[side] = to[side]
    }
    taps.push(bank)
  }
  if (low[side] === high[side]) return
  return {
    side,
    along,
    low,
    high,
    cross: cross.bank,
    through: through.bank,
    taps,
    reach: Math.max(cross.reach, through.reach),
  }
}

export function sharedCorners(
  requests: SimpleRouteJson[],
): CornerField | undefined {
  const wraps = requests.map(wrappedEdge).filter((b) => b !== undefined)
  for (const cross of wraps) {
    const origin = meanPoint(cross.bank.pins.map((p) => p.from))
    for (const through of wraps) {
      const field = cornerField(requests, cross, through)
      if (!field) continue
      const { side, along, low, high } = field
      const target = meanPoint(through.bank.pins.map((p) => p.from))
      if ((origin[side] - low[side]) * (high[side] - low[side]) >= 0) continue
      if ((target[along] - low[along]) * (high[along] - low[along]) >= 0)
        continue
      return field
    }
  }
}
