import { routeFan } from "./fan"
import { leadEnd, padPosition } from "./field"
import { trim } from "./trim"
import type { Position } from "./cuts"
import type { BallField, Leg, Shelf, XY } from "./model"

interface Return {
  turn: Leg
  end: XY
  start: XY
}

function returnGates({
  pending,
  outer,
  board,
}: {
  pending: Leg[]
  outer: Leg[]
  board: Leg[]
}): Leg[] | undefined {
  const left = Math.min(...pending.map((t) => leadEnd(t)[0]))
  const top = Math.max(...pending.map((t) => leadEnd(t)[1]))
  const bottom = Math.min(...pending.map((t) => t.site[1]))
  const returns: Return[] = []
  for (const turn of outer) {
    const [x, y] = leadEnd(turn)
    if (x < left || y >= top) continue
    const lead = board.find((t) => t.i === turn.i && t.j === turn.j)
    if (!lead) return
    const at = lead.path.findIndex(
      ([u, v], i, path) =>
        i > 0 && v < bottom && v === path[i - 1][1] && u < path[i - 1][0],
    )
    if (at < 0) return
    returns.push({ turn, start: lead.path[at - 1], end: lead.path[at] })
  }
  if (!returns.length) return []
  // Rejoin halfway along the straight section shared by the whole bundle.
  // A gate is a wire target. It does not add a layer transition.
  const low = Math.max(...returns.map((r) => r.end[0]))
  const high = Math.min(...returns.map((r) => r.start[0]))
  const x = Math.round(low + high) / 2
  if (x <= low || x >= high) return
  return returns.map(({ turn, end }) => ({
    ...turn,
    site: [x, end[1]],
    gate: true,
  }))
}

function reconnect(lead: Leg, gate: Leg, context: BallField): boolean {
  const [x, y] = gate.site
  const at = lead.path.findIndex(
    ([u, v], i, path) =>
      i > 0 && v === y && path[i - 1][1] === y && u < x && path[i - 1][0] > x,
  )
  if (at < 0) return false
  lead.path = trim([...gate.path, ...lead.path.slice(at)], context)
  return true
}

// Route both side rows and the tracks crossing their exits together.
// Shared-pad branches keep their common prefix up to the return channel.
export function* joinSideRows(
  { shelf, outer, board }: { shelf: Shelf; outer: Leg[]; board: Leg[] },
  context: BallField,
): Generator<void, Leg[] | undefined> {
  const pending: Leg[] = []
  const { primary, secondary } = shelf
  for (const lead of shelf.side) {
    const row = lead.i === primary[0].i ? primary : secondary
    const target = row[lead.j]
    if (lead.site[0] === target.site[0] && lead.site[1] === target.site[1]) {
      board.push(lead)
    } else {
      pending.push(target)
    }
  }
  if (!pending.length) return board
  const gates = returnGates({ pending, outer, board })
  if (!gates) return
  const pads = new Set(gates.map((t) => padPosition(t, context)))
  const fixed = board.filter((t) => !pads.has(padPosition(t, context)))
  const rs = [...pending, ...gates]
  const points = rs.flatMap((t) => [t.site, leadEnd(t)])
  const xs = points.map((p) => p[0]),
    ys = points.map((p) => p[1])
  const margin = context.pitch / context.unit
  const joined = yield* routeFan(
    {
      rs,
      bounds: [
        Math.min(...xs) - margin,
        Math.min(...ys) - margin,
        Math.max(...xs) + margin,
        Math.max(...ys) + margin,
      ],
      options: { fixed, rotations: [1, 0, 2, 3], fromPads: [true, false] },
    },
    context,
  )
  if (!Array.isArray(joined)) return
  const byPad = new Map<Position, Leg>()
  for (const leg of joined) {
    if (leg.gate) byPad.set(padPosition(leg, context), leg)
  }
  for (const lead of board) {
    const gate = byPad.get(padPosition(lead, context))
    if (gate && !reconnect(lead, gate, context)) return
  }
  return [...board, ...joined.slice(0, pending.length)]
}
