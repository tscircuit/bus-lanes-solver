import { assembleBank } from "./assemble-bank"
import { BoardGrid } from "./board-branches/board-grid"
import { distance } from "./geometry"
import { gridBanks, type GridBank } from "./multi-row-bank"
import { preserveArrayAccess } from "./preserve-array-access"
import type { BankLane } from "./project-bus-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { getBankContext, gridCorridors } from "./route-bus-bank"
import type { Point, SimpleRouteJson, Trace } from "./types"

// Leave room for both the parallel carrier and the top-side fan. Only
// consider a straight shot with an outside row facing the connector.
function* facingLanding(
  bank: GridBank,
): Generator<void, BankLane[] | undefined> {
  const { pins } = bank.ctx
  const first = pins[0].from
  const last = pins.at(-1)!.from
  const across =
    Math.abs(first.x - last.x) > Math.abs(first.y - last.y) ? "y" : "x"
  const depths = pins.map((p) => p.to[across])
  const depth = (Math.max(...depths) + Math.min(...depths)) / 2
  let best: BankLane[] | undefined
  let cost = Infinity
  for (const corridor of gridCorridors(bank)) {
    if (!corridor) {
      yield
      continue
    }
    const { landing, candidates } = corridor
    const { lanes } = candidates[0]
    const a = lanes[0].carrier
    const b = lanes.at(-1)!.carrier
    if (Math.abs(a.at(-1)![across] - b.at(-1)![across]) > 1e-6) continue
    if (Math.abs(a[0][across] - b[0][across]) > 1e-6) continue
    const start = a[0][across]
    const end = landing.center[across]
    if ((start - end) * (end - depth) <= 0) continue
    // Rank the whole connection by its straight-line lower bound. The
    // shortest carrier alone can put all the work on the package escape.
    let score = 0
    for (const [i, lane] of lanes.entries()) {
      const launch = lane.carrier[0]
      const site = lane.carrier.at(-1)!
      score +=
        distance(pins[i].from, launch) +
        distance(launch, site) +
        distance(site, pins[i].to)
    }
    if (score >= cost) continue
    cost = score
    best = lanes
  }
  return best
}

export function* planArrayLanding(
  input: SimpleRouteJson,
): Generator<void, RepairedBusDogbones | undefined> {
  if (!BoardGrid.canSubdivide(input)) return
  const ctx = getBankContext(input)
  if (!ctx) return
  const first = ctx.pins[0].to
  const id = input.obstacles.find(
    (p) => p.shape === "circle" && distance(p.center, first) < 1e-6,
  )?.componentId
  if (!id) return
  for (const bank of gridBanks(ctx)) {
    if (!bank) {
      yield
      continue
    }
    if (!bank.compacted) continue
    const lanes = yield* facingLanding(bank)
    if (!lanes) continue
    // The landing currently ends at its drill. Route it to the real pad
    // together with the other balls before accepting any of this copper.
    const plan = assembleBank({ input, bank: lanes, surface: "top" })
    if (!plan) continue
    const landingPads = new Map<Trace, Point>()
    // assembleBank adds the launch then the landing for each lane.
    for (const [i, pin] of bank.ctx.pins.entries()) {
      const landing = plan.escapes[2 * i + 1]
      if (!landing) return
      landingPads.set(landing, pin.to)
    }
    const accessible = yield* preserveArrayAccess({
      input,
      plan,
      componentId: id,
      landingPads,
    })
    if (!accessible) return
    return plan
  }
}
