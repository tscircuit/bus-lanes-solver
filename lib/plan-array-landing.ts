import { addArrayNeighbors, neighboringBanks } from "./shared-array-landing"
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

// On a large board, prefer an outside row on the connector side of
// the package. A carrier running under the balls consumes their drill sites.
function* outsideLandings(bank: GridBank): Generator<void | BankLane[]> {
  const { pins } = bank.ctx
  const source = bank.launches[0].center
  const xs = pins.map((p) => p.to.x)
  const ys = pins.map((p) => p.to.y)
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (Math.min(...ys) + Math.max(...ys)) / 2,
  }
  for (const corridor of gridCorridors(bank)) {
    if (!corridor) {
      yield
      continue
    }
    const { landing, candidates } = corridor
    const { lanes } = candidates[0]
    const a = lanes[0].carrier.at(-1)!
    const b = lanes.at(-1)!.carrier.at(-1)!
    const vertical = Math.abs(a.x - b.x) < 1e-6
    const along = vertical ? "y" : "x"
    const across = vertical ? "x" : "y"
    if (Math.abs(landing.center[along] - center[along]) > 1e-6) continue
    const end = landing.center[across]
    if ((source[across] - end) * (end - center[across]) <= 0) continue
    // Keep the bend outside the package. A return loop doubles back
    // under the landing and blocks the same fan we are trying to free.
    const direction = Math.sign(end - source[across])
    if (
      lanes.some((lane) =>
        lane.carrier.some((p) => (p[across] - end) * direction > 1e-6),
      )
    )
      continue
    yield lanes
  }
}

function* landingOptions(
  bank: GridBank,
  local: boolean,
): Generator<void | BankLane[]> {
  if (local) return yield* outsideLandings(bank)
  const lanes = yield* facingLanding(bank)
  if (lanes) yield lanes
}

export function* planArrayLanding(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[] = [],
): Generator<void, RepairedBusDogbones | undefined> {
  const local = !BoardGrid.canSubdivide(input)
  const ctx = getBankContext(input)
  if (!ctx) return
  const first = ctx.pins[0].to
  const id = input.obstacles.find(
    (p) => p.shape === "circle" && distance(p.center, first) < 1e-6,
  )?.componentId
  if (!id) return
  const balls = input.obstacles
    .filter((o) => o.componentId === id && o.shape === "circle")
    .map((p) => p.center)
  const neighbors = neighboringBanks({ input, requests, balls })
  for (const bank of gridBanks(ctx)) {
    if (!bank) {
      yield
      continue
    }
    if (!bank.compacted) continue
    if (local && !BoardGrid.canSubdivide(bank.grid.input)) continue
    for (const lanes of landingOptions(bank, local)) {
      if (!lanes) {
        yield
        continue
      }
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
      const field = yield* addArrayNeighbors({
        input,
        plan,
        neighbors,
        balls,
        landingPads,
      })
      if (!field) continue
      const accessible = yield* preserveArrayAccess({
        input: field,
        plan,
        componentId: id,
        landingPads,
        bounds: local ? bank.grid.input.bounds : undefined,
      })
      if (accessible) return plan
      if (!local) return
    }
  }
}
