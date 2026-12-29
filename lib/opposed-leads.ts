import type { BankContext } from "./find-via-rows"
import { bankViaClearance, padExit } from "./project-bus-bank"
import { packageBank } from "./route-bus-bank"
import type { SimpleRouteJson, Point } from "./types"
import { row, type CornerRow } from "./corner-rows"
import { distance } from "./geometry"

export interface EndGroup {
  rows: CornerRow[]
  primary: CornerRow[]
  deferred: CornerRow[]
}

function projectSplit(
  wrap: BankContext,
  banks: BankContext[],
  side: keyof Point,
  reach: number,
): EndGroup | undefined {
  const { pins, pitch, width, input } = wrap
  const along = side === "x" ? "y" : "x"
  const near = pins[0].to[side],
    far = pins.at(-1)!.to[side]
  const sx = Math.sign(far - near)
  const edge = pins.filter((p) => p.to[side] === far)
  if (edge.length < 2 || pins.length - edge.length < 2 || !sx) return
  const sy = Math.sign(edge.at(-1)!.to[along] - edge[0].to[along])
  if (!sy || pins.some((p) => p.to[side] !== near && p.to[side] !== far)) return
  const inner = banks.find(
    (b) => b.pins.every((p) => p.to[side] === far) && sharesPad(b, wrap),
  )
  if (!inner) return
  const nearRows = banks.filter((b) => b.pins.every((p) => p.to[side] === near))
  const outer = nearRows.find(
    (b) => b.pins[0].to[along] * sy > b.pins.at(-1)!.to[along] * sy,
  )
  if (!outer) return
  const end = nearRows.find((b) => b !== outer && sharesPad(b, outer))
  if (!end) return
  const gap = width + bankViaClearance(input)
  const snap = (n: number, step = gap) => Math.round(n / step) * step
  const step = distance(edge[0].to, edge[1].to)
  const lower = edge[0].to[along] - sy * (inner.pins.length - 1) * pitch
  // Leave a full bank's width beyond the far edge for the hairpin.
  const main = row(
    wrap,
    side,
    snap(far + sx * (pins.length + 1) * pitch),
    lower,
    sy * pitch,
  )
  // The folded connector needs a wire channel between adjacent barrels.
  const center = (near + far) / 2
  const mid = row(
    inner,
    side,
    snap(center + sx * gap),
    inner.pins[0].to[along] + sy * gap,
    sy * (pitch + gap),
  )
  const outside = row(
    outer,
    side,
    snap(near - sx * (reach + pitch), width),
    lower - sy * outer.pins.length * pitch,
    sy * pitch,
  )
  const radius = ((inner.pins.length - 1) * mid.bank.pitch) / 2
  const tangent = Math.ceil((radius * (Math.SQRT2 - 1) + width) / gap) * gap
  const top = row(
    end,
    along,
    mid.sites.at(-1)![along] + sy * tangent,
    snap(near - sx * step),
    sx * pitch,
  )
  return {
    rows: [main, mid, outside, top],
    primary: [mid, main, outside],
    deferred: [top],
  }
}

export function sharesPad(a: BankContext, b: BankContext): boolean {
  return a.pins.some(
    ({ to }) =>
      to.pcb_port_id &&
      b.pins.some(
        (p) => p.to.pcb_port_id === to.pcb_port_id && distance(p.to, to) < 1e-6,
      ),
  )
}

export function opposedLeads(
  requests: SimpleRouteJson[],
): EndGroup | undefined {
  for (const r of requests) {
    const connection = r.connections[0]
    const a = connection.pointsToConnect[1],
      b = r.connections.at(-1)!.pointsToConnect[1]
    const exit = padExit(r, { connection, terminal: a })
    if (!exit) continue
    const side = exit.axis
    if (Math.abs(a[side] - b[side]) < 2 * exit.reach) continue
    if (
      !r.connections.every(
        (c) =>
          c.pointsToConnect[1][side] === a[side] ||
          c.pointsToConnect[1][side] === b[side],
      )
    )
      continue
    const wrap = packageBank(r)
    if (!wrap) continue
    const others = requests
      .filter(
        (o) =>
          o !== r &&
          (o.connections[0].pointsToConnect[1][side] === a[side] ||
            o.connections[0].pointsToConnect[1][side] === b[side]),
      )
      .map(packageBank)
      .filter((b) => b !== undefined)
    const group = projectSplit(wrap, others, side, exit.reach)
    if (group) return group
  }
}
