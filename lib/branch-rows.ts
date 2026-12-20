import type { EdgeLayout } from "./blocked-rows"
import { row } from "./corner-rows"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import type { PlacedBank } from "./nearby-banks"
import { sharesPad } from "./opposed-leads"
import { meanPoint } from "./route-site-row"
import { turnClearance } from "./turned-bus-runs"

// When a branch uses an entire occupied edge, lead it out past the corner.
// The other edge and the inner pads share one surface search so the first
// escape cannot seal in an unrelated pad behind it.
export function branchRows({
  banks,
  pending,
  placed,
}: {
  banks: BankContext[]
  pending: BankContext[]
  placed: PlacedBank[]
}): EdgeLayout[] | undefined {
  for (const branch of pending) {
    const edge = banks.find(
      (b) =>
        b !== branch &&
        b.pins.every((p) =>
          branch.pins.some(
            (q) => p.to.pcb_port_id && q.to.pcb_port_id === p.to.pcb_port_id,
          ),
        ),
    )
    if (!edge) continue
    const start = branch.pins[0].to
    const last = branch.pins.at(-1)!.to
    const side = edge.pins.every((p) => p.to.x === last.x) ? "x" : "y"
    const along = side === "x" ? "y" : "x"
    const sx = Math.sign(last[side] - start[side])
    const sy = Math.sign(start[along] - last[along])
    if (!sx || !sy || edge.pins.some((p) => p.to[side] !== last[side])) continue
    const trunk = banks.find(
      (b) =>
        b !== branch &&
        b.pins[0].to[along] === start[along] &&
        !sharesPad(b, branch),
    )
    const prior = placed.find((p) => p.request === trunk?.input)
    if (!trunk || !prior) continue
    const wall = trunk.pins.at(-1)!.to[side]
    const inner = pending.find(
      (b) => b !== branch && b.pins[0].to[side] === wall,
    )
    if (!inner) continue
    const drills = []
    for (const pin of trunk.pins) {
      const path = prior.plan.escapes.find(
        (e) =>
          e.connection_name === pin.connection.name &&
          distance(e.route[0], pin.to) < 1e-6,
      )
      if (!path) return
      const { x, y } = path.route.at(-1)!
      drills.push({ x, y })
    }
    const { pitch } = branch
    const end = row(
      branch,
      along,
      sy * Math.ceil(sy * start[along] + turnClearance(branch)),
      Math.round(last[side] - sx * 2 * pitch),
      sx * pitch,
    )
    const mid = meanPoint(inner.pins.map((p) => p.to))
    const gap = inner.width + inner.input.defaultObstacleMargin!
    const inside = row(
      inner,
      side,
      Math.round(mid[side]),
      Math.round(mid[along]),
      -sy * (inner.pitch + gap),
    )
    const outside = { bank: trunk, sites: drills }
    return [
      { layout: "dense", rows: [end], order: [{ row: end, approach: "turn" }] },
      {
        layout: "inward",
        rows: [outside, inside],
        order: [
          { row: outside, approach: "direct" },
          { row: inside, approach: "direct" },
        ],
      },
    ]
  }
}
