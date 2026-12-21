import type { FailedSurfaceRows, LandingSites } from "./failed-surface-rows"
import {
  edgePitches,
  gridBanks,
  surfaceEscapes,
  type GridBank,
} from "./multi-row-bank"
import { directCorridors, type Corridor } from "./bus-corridor"
import { offsetPath } from "./coupled-pair-routing"
import { length } from "./geometry"
import {
  findViaRows,
  getGridPitches,
  rowPads,
  type BankContext,
} from "./find-via-rows"
import { routedPathIsSelfClear } from "./length-tuning"
import { getBusBank } from "./get-bus-bank"
import { bankViaClearance, type BankLane } from "./project-bus-bank"
import { blockedSiteCost, getGridDrillSites } from "./grid-drill-sites"
import { getGridStep, wrappedGridStep, type ViaRow } from "./project-via-rows"
import { signalWidth } from "./repair-bus-dogbones"
import { searchBusCorridor } from "./search-bus-corridor"
import type { Point, SimpleRouteJson } from "./types"
import { fixedCopper, VectorScene } from "./vector-scene"

// Bound the shortlist before running the more expensive copper checks.
const candidateLimit = 20

interface Candidate {
  lanes: BankLane[]
  facing: boolean
  score: number
}

function expandCorridor({
  corridor: { launch, landing, path, sign },
  ctx: { pins, pitch, width },
  scene,
}: {
  corridor: Corridor
  ctx: BankContext
  scene: VectorScene
}): BankLane[] | undefined {
  const middle = (pins.length - 1) / 2
  const lanes: BankLane[] = []
  for (const [i, { connection, from }] of pins.entries()) {
    const carrier = offsetPath(path, sign * pitch * (i - middle))
    // A tight return can pinch an inner lane. Stop at the first invalid
    // offset instead of constructing the rest of a rejected corridor.
    if (
      !scene.pathVisible(carrier) ||
      !routedPathIsSelfClear(carrier, width / 2 + scene.margin)
    )
      return
    lanes.push({
      connection,
      from,
      launch: launch.paths[i],
      landing: landing.paths[i],
      carrier,
    })
  }
  return lanes
}

function facesSource({ launch, landing }: Corridor, ctx: BankContext): boolean {
  if (!landing.straight || launch.heading % 4 !== landing.heading % 4)
    return false
  const along = landing.heading % 4 === 0 ? "x" : "y"
  const { from, to } = ctx.pins[0]
  return (landing.center[along] - to[along]) * (from[along] - to[along]) >= 0
}

interface Endpoints {
  launches: ViaRow[]
  landings: ViaRow[]
  radius: number
  allowReturn: boolean
}

export function* directPaths(
  { launches, landings, radius, allowReturn }: Endpoints,
  pitch: number,
): Generator<Corridor | undefined> {
  for (const launch of launches) {
    yield
    for (const landing of landings)
      yield* directCorridors({ launch, landing, pitch, radius, allowReturn })
  }
}

export function* rankCorridors(
  {
    paths,
    scene,
    preferFacing,
    sites,
  }: {
    paths: Generator<Corridor | undefined>
    scene: VectorScene
    preferFacing: boolean
    sites: Point[]
  },
  ctx: BankContext,
): Generator<void, Candidate[]> {
  const candidates: Candidate[] = []
  for (const corridor of paths) {
    if (!corridor) {
      yield
      continue
    }
    const { launch, landing, path } = corridor
    // Charge one pitch per bend and prefer a landing facing the source
    // so the far side of the package remains free for the next bank.
    const cost =
      (launch.length + landing.length) / ctx.pins.length +
      length(path) +
      ctx.pitch * (path.length - 2)
    const facing = preferFacing && facesSource(corridor, ctx)
    const last = candidates.at(-1)
    if (last && candidates.length === candidateLimit) {
      if (last.facing && !facing) continue
      if (last.facing === facing && cost > last.score) continue
    }
    const lanes = expandCorridor({ corridor, ctx, scene })
    if (!lanes) continue
    const lengths = lanes.map(
      (lane) =>
        length(lane.launch) + length(lane.carrier) + length(lane.landing),
    )
    const spread = Math.max(...lengths) - Math.min(...lengths)
    const score =
      cost + spread / ctx.pins.length + blockedSiteCost({ sites, lanes }, ctx)
    candidates.push({ lanes, facing, score })
    candidates.sort(
      (a, b) => Number(b.facing) - Number(a.facing) || a.score - b.score,
    )
    if (candidates.length > candidateLimit) candidates.pop()
    if (!preferFacing && candidates.length === candidateLimit) break
  }
  return candidates
}

export function getBankContext(
  input: SimpleRouteJson,
): BankContext | undefined {
  const width = signalWidth(input, input.connections[0])
  if (input.connections.some((c) => signalWidth(input, c) !== width)) return
  const pitch = Math.max(
    (input.minViaPadDiameter ?? 0.6) + bankViaClearance(input),
    (input.minViaHoleDiameter ?? 0.3) +
      (input.minViaHoleEdgeToViaHoleEdgeClearance ?? 0),
    width +
      (input.minTraceToPadEdgeClearance ??
        input.defaultObstacleMargin ??
        0.075),
  )
  // Folded headers have no single straight edge. Preserve declaration
  // order and reject any fan that would cross before the via row.
  const pins =
    getBusBank(input.connections)?.pins ??
    input.connections.map((connection) => ({
      connection,
      from: connection.pointsToConnect[0],
      to: connection.pointsToConnect[1],
    }))
  return { input, pins, pitch, width, copper: fixedCopper(input) }
}

// Keep the ordering provided by either end of the bank while presenting
// the package end consistently to the surface search.
export function packageBank(input: SimpleRouteJson): BankContext | undefined {
  const bank = getBankContext(input)
  if (!bank) return
  const pins = bank.pins.map(({ connection }) => ({
    connection,
    from: connection.pointsToConnect[0],
    to: connection.pointsToConnect[1],
  }))
  return { ...bank, pins }
}

export function* routeBusBank({
  input,
  reserveBanks,
  retry,
  failedRows,
}: {
  input: SimpleRouteJson
  reserveBanks: boolean
  failedRows?: FailedSurfaceRows
  retry?: "shared" | "wider" | "outside" | "turn"
}): Generator<BankLane[] | void> {
  const ctx = getBankContext(input)
  if (!ctx) return
  if (retry === "outside" || retry === "turn") {
    for (const bank of gridBanks({
      ...ctx,
      outside: retry === "outside",
      slideLaunch: retry === "turn",
    })) {
      if (bank) yield* routeMultiRowBank(bank)
      else yield
    }
    return
  }
  if (retry) ctx.repacking = true
  if (retry === "wider") {
    const wider = [...edgePitches(ctx)][1]
    if (!wider) return
    ctx.pitch = wider
  }
  yield* routeAtPitch(ctx)
  // A row of BGA pads may only have drill clearance between the balls.
  // Keep both via rows at that pitch so the lanes can still turn together.
  for (const pitch of getGridPitches(ctx))
    yield* routeAtPitch({ ...ctx, pitch })
  if (input.traces?.length && !reserveBanks) return
  for (const bank of gridBanks(ctx)) {
    if (!bank) yield
    else yield* routeMultiRowBank(bank, failedRows)
  }
}

export function* gridCorridors(
  bank: GridBank,
): Generator<void | { landing: ViaRow; candidates: Candidate[] }> {
  const { ctx } = bank
  const { input } = ctx
  // Reserve a complete parallel corridor before searching the local
  // surface escapes. A drill belongs to exactly one lane for the search.
  const { pitch } = ctx
  const scene = new VectorScene(
    input,
    { name: "", pointsToConnect: [{ ...ctx.pins[0].from, layer: "bottom" }] },
    ctx.width,
    ctx.copper,
  )
  const radius = (pitch * (ctx.pins.length - 1)) / 2
  for (const landing of bank.landings) {
    const paths = directPaths(
      {
        launches: bank.launches,
        landings: [landing],
        radius,
        allowReturn: !!ctx.slideLaunch && !ctx.sharedLanding,
      },
      ctx.width + bankViaClearance(input),
    )
    const candidates = yield* rankCorridors(
      { paths, scene, sites: [], preferFacing: false },
      ctx,
    )
    if (!candidates.length) continue
    yield { landing, candidates }
  }
}

export function* routeMultiRowBank(
  bank: GridBank,
  failedRows?: FailedSurfaceRows,
): Generator<BankLane[] | void> {
  const { ctx } = bank
  let failed: Set<LandingSites> | undefined
  let searches = 0
  for (const entry of gridCorridors(bank)) {
    if (!entry) {
      yield
      continue
    }
    const { landing, candidates } = entry
    // Each landing needs a new surface negotiation. Apply the same
    // shortlist limit to secondary pitches with a reachable corridor.
    if (!ctx.sharedLanding && bank.compacted && searches >= candidateLimit)
      return
    if (!searches && !ctx.repacking) failed = failedRows?.forBank(bank)
    searches++
    const approaches = ctx.sharedLanding
      ? landing.paths
      : yield* surfaceEscapes({ bank, landing, failed })
    if (!approaches) continue
    for (const { lanes } of candidates)
      yield lanes.map((lane, i) => ({ ...lane, landing: approaches[i] }))
  }
}

function gridApproach(ctx: BankContext): {
  sites: Point[]
  allowReturn: boolean
} {
  const pads = rowPads("to", ctx)
  const wrap = wrappedGridStep(pads)
  const step = getGridStep(pads) ?? wrap
  const direct = { sites: [], allowReturn: false }
  if (!step || Math.abs(Math.hypot(step.x, step.y) - ctx.pitch) > 1e-6)
    return direct
  const header = getGridStep(rowPads("from", ctx))
  if (!header && !wrap) return direct
  const sites = getGridDrillSites(ctx)
  return { sites, allowReturn: !!header && sites.length > 0 }
}

// When the BGA supplies the lane order, leave toward the other package
// first. Crossing behind the row can block escapes from the inner balls.
function launchRows(launches: ViaRow[], ctx: BankContext): ViaRow[][] {
  const grid = getGridStep(rowPads("from", ctx))
  if (!grid || Math.abs(Math.hypot(grid.x, grid.y) - ctx.pitch) > 1e-6)
    return [launches]
  if (getGridStep(rowPads("to", ctx))) return [launches]

  const { from, to } = ctx.pins[0]
  const axis = grid.x ? "y" : "x"
  const facing: ViaRow[] = []
  const opposite: ViaRow[] = []
  for (const row of launches) {
    const direction = row.center[axis] - from[axis]
    if (direction * (to[axis] - from[axis]) > 0) facing.push(row)
    else opposite.push(row)
  }
  return [facing, opposite].filter((rows) => rows.length)
}

function* routeAtPitch(ctx: BankContext): Generator<BankLane[] | void> {
  const { input, pitch, pins, copper, width } = ctx
  const radius = (pitch * (pins.length - 1)) / 2
  const layer = pins[0].from.layer === "top" ? "bottom" : "top"
  const carrier = { name: "", pointsToConnect: [{ ...pins[0].from, layer }] }
  const scene = new VectorScene(input, carrier, width, copper)
  // First keep the via rows near the pads. Then allow a bank to move
  // sideways as a unit. Search longer detours only if both projections fail.
  const nearby = Array.from({ length: 15 }, (_, i) => 2 * i * pitch)
  const shifts = [-1, 1].flatMap((sign) =>
    [0.5, 0.75, 1].map((scale) => sign * radius * scale),
  )
  const { sites, allowReturn } = gridApproach(ctx)
  if (allowReturn && width > 0) {
    // Fit a folded launch between adjacent escape channels.
    for (let i = 1; i < 10; i++) nearby.push((i * pitch) / 10)
    const increment = Math.max(width / 2, pitch / 16)
    for (let i = 1; i <= 8; i++) shifts.push(-i * increment, i * increment)
  }
  const reach = Array.from({ length: 13 }, (_, i) => i * 5 * pitch)
  for (const mode of ["near", "shift", "search"]) {
    if (allowReturn && mode === "shift") continue
    const extensions = mode === "search" ? reach : nearby
    let offsets = mode === "shift" ? shifts : [0]
    if (allowReturn && mode === "near") offsets = [0, ...shifts]
    const launches = yield* findViaRows(
      { side: "from", extensions, shifts: offsets },
      ctx,
    )
    if (!launches.length) continue
    const landings = yield* findViaRows(
      { side: "to", extensions, shifts: [0] },
      ctx,
    )
    if (!landings.length) continue
    for (const rows of launchRows(launches, ctx)) {
      const ends = { launches: rows, landings, radius, allowReturn }
      const paths =
        mode === "search"
          ? searchBusCorridor({
              ...ends,
              scene: new VectorScene(
                input,
                carrier,
                2 * radius + width,
                copper,
              ),
              pitch,
              limit: 180000,
            })
          : directPaths(ends, pitch)
      const candidates = yield* rankCorridors(
        { paths, scene, sites, preferFacing: mode !== "search" },
        ctx,
      )
      for (const candidate of candidates) yield candidate.lanes
    }
  }
}
