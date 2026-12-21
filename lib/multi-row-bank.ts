import { BoardGrid, type Cell } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import { surfacePath } from "./board-branches/branch-traces"
import { collectTrees, type Tree } from "./board-branches/connection-trees"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { supportsGrid } from "./board-branches/route-board-branches"
import type { LandingSites } from "./failed-surface-rows"
import { distance, simplify } from "./geometry"
import { VectorScene } from "./vector-scene"
import { CopperIndex } from "./copper-index"
import {
  findViaRows,
  rowFrames,
  rowPads,
  rowIsClear,
  type BankContext,
} from "./find-via-rows"
import {
  channelRow,
  compactFan,
  type Pad,
  type ViaRow,
} from "./project-via-rows"
import { routedPathIsSelfClear } from "./length-tuning"
import type { Point } from "./types"

export interface GridBank {
  compacted?: boolean
  fixed: Int32Array
  starts: Cell[]
  ctx: BankContext
  grid: BoardGrid
  search: BranchSearch
  trees: Tree[]
  launches: ViaRow[]
  landings: Generator<ViaRow>
}

// Rotate only the frame used to enumerate drill sites. The router always
// sees the original pad positions and connection order.
function rotate(p: Point, ccwQuarterTurns: number): Point {
  switch (ccwQuarterTurns % 4) {
    case 1:
      return { x: -p.y, y: p.x }
    case 2:
      return { x: -p.x, y: -p.y }
    case 3:
      return { x: p.y, y: -p.x }
    default:
      return p
  }
}

function orderedRows(
  points: Pad[],
): { pads: Point[]; pitch: number; turn: number } | undefined {
  if (points.length < 3 || points.some((p) => p.axis)) return
  for (let turn = 0; turn < 4; turn++) {
    const pads = points.map((p) => rotate(p, turn))
    const pitch = Math.max(...pads.slice(1).map((p, i) => p.x - pads[i].x))
    if (pitch <= 0) continue
    const wrap = pads.findIndex((p, i) => i > 0 && p.x < pads[i - 1].x)
    if (wrap < 0) continue
    const valid = pads.slice(1).every((pad, i) => {
      const dx = pad.x - pads[i].x,
        dy = pad.y - pads[i].y
      if (Math.abs(dx - pitch) < 1e-6 && Math.abs(dy) < 1e-6) return true
      return (
        dx < 0 &&
        Math.abs(dy - pitch) < 1e-6 &&
        Math.abs(dx / pitch - Math.round(dx / pitch)) < 1e-6
      )
    })
    if (valid) return { pads, pitch, turn }
  }
}

function spreadLaunches(ctx: BankContext): {
  straight: ViaRow[]
  turned: ViaRow[]
} {
  const pads = rowPads("from", ctx)
  const straight: ViaRow[] = []
  const turned: ViaRow[] = []
  if (!pads.length) return { straight, turned }
  const scenes = ctx.pins.map(
    (pin) => new VectorScene(ctx.input, pin.connection, ctx.width, ctx.copper),
  )
  const index = new CopperIndex(ctx.copper)
  for (const frame of rowFrames(pads, ctx)) {
    if (frame.order > 0 && frame.pads.every((p) => p.axis === "x")) {
      const row = compactFan(frame)
      if (rowIsClear({ row, frame, scenes, index })) straight.push(row)
    }
    // A full-pitch turn needs no extra run for spreading the lanes.
    if (!frame.pads.every((p) => p.axis === "y")) continue
    const run =
      Math.max(...frame.pads.map((p) => p.x)) +
      frame.viaMargin +
      frame.tracePitch
    for (const sign of [-1, 1]) {
      const row = channelRow(
        { sign, gap: frame.pitch, extension: 0, run },
        frame,
      )
      if (rowIsClear({ row, frame, scenes, index })) turned.push(row)
    }
  }
  return { straight, turned }
}

// A landing runs either between the ball rows or along a column. Snap
// each site to the gaps between balls. Outside the array only drill and
// copper clearance constrain the transverse position.
function landingRow({
  at,
  vertical,
  turn,
  pads,
  pitch,
}: {
  at: Point
  vertical: boolean
  turn: number
  pads: Point[]
  pitch: number
}): ViaRow {
  const half = (pads.length - 1) / 2
  const along = vertical ? "y" : "x"
  const paths = pads.map((_, i) => [
    rotate({ ...at, [along]: at[along] + (i - half) * pitch }, 4 - turn),
  ])
  const heading = ((vertical ? 0 : 6) + 8 - 2 * turn) % 8
  return {
    center: rotate(at, 4 - turn),
    heading,
    paths,
    length: 0,
    straight: false,
  }
}

interface BallArray {
  staggeredLanding?: boolean
  sharedLanding?: boolean
  pads: Point[]
  pitch: number
  turn: number
  center: Point
  edge: number
}

// When the entire via bank fits along the edge of the array, the
// connector can keep its normal drill pitch. Put the row outside the
// balls and negotiate only the individual escapes on the package layer.
function* outsideRows({
  array,
  pitch,
  approach,
}: {
  array: BallArray
  pitch: number
  approach?: Point
}): Generator<ViaRow> {
  const { center, pads, turn } = array
  for (const vertical of [false, true]) {
    const along = vertical ? "y" : "x"
    const across = vertical ? "x" : "y"
    const extent = Math.max(
      ...pads.map((p) => Math.abs(p[across] - center[across])),
    )
    const distances: number[] = []
    for (
      let gap = array.pitch;
      gap <= 2 * array.edge + 1e-6;
      gap += array.pitch
    ) {
      distances.push(extent + gap)
    }
    // For a narrower retry, keep the ball order and try the side facing
    // the connector first. The full-pitch search already tried both orders.
    const offsets = [...distances, ...distances.map((x) => -x)]
    const sign = approach && approach[across] < center[across] ? -1 : 1
    for (const offset of offsets) {
      const shifts = [0, -pitch, pitch]
      if (array.staggeredLanding && approach) {
        shifts.length = 0
        const direction = Math.sign(approach[along] - center[along])
        for (let i = 2; i * pitch <= array.edge + 2 * pitch; i++)
          shifts.push(i * pitch * direction)
      }
      for (const shift of shifts) {
        const at = {
          ...center,
          [across]: center[across] + sign * offset,
          [along]: center[along] + shift,
        }
        const row = landingRow({ at, vertical, turn, pads, pitch })
        yield row
        if (!approach) yield opposite(row)
      }
    }
  }
}

function opposite(row: ViaRow): ViaRow {
  return {
    ...row,
    heading: (row.heading + 4) % 8,
    paths: row.paths.toReversed(),
  }
}

function* landingSites(array: BallArray, launch: Point): Generator<ViaRow> {
  const { pads, pitch, center } = array
  const half = (pads.length - 1) / 2
  // Align the first full run after the wrap with its matching via slots.
  const first = pads.findIndex((p, i) => i > 0 && p.x < pads[i - 1].x)
  const alignment = Math.floor(
    (pads[first].x - center.x) / pitch + half - first + 1e-6,
  )
  const side = Math.abs(launch.x - center.x) > half * pitch
  // The same bank can approach the row from either direction.
  yield* orientedSites({ array, alignment, side })
  for (const row of orientedSites({ array, alignment, side })) {
    yield opposite(row)
  }
}

function* orientedSites({
  array,
  alignment,
  side,
}: {
  array: BallArray
  alignment: number
  side: boolean
}): Generator<ViaRow> {
  const { pads, pitch, center, edge, turn } = array
  const half = (pads.length - 1) / 2
  for (const vertical of [side, !side]) {
    const along = vertical ? "y" : "x"
    const across = vertical ? "x" : "y"
    let sites = vertical
      ? [0, -pitch, pitch, -2 * pitch, 2 * pitch, -edge, edge]
      : [pitch / 2, -pitch / 2, 1.5 * pitch, -1.5 * pitch, -edge, edge]
    let shifts = vertical
      ? [0, -1, 1, -2, 2, -3, 3]
      : [alignment, 0, -1, 1, -2, 2, -3, 3]
    if (!array.sharedLanding) {
      sites = vertical
        ? [-edge, 0, -pitch, pitch, edge]
        : [pitch / 2, -pitch / 2, -edge, edge]
      shifts = vertical ? [0, -1, -2, 1] : [alignment, 0, -1, 1]
    }
    const firstSlot = pads[0][along] + (half + 0.5) * pitch
    const offset = vertical ? pitch / 2 : 0
    const origin = snapToPitch({
      position: center[along] + offset,
      origin: firstSlot,
      pitch,
    })
    const transverse = sites.map((delta) => {
      const position = center[across] + delta
      if (Math.abs(delta) >= edge) return position
      return snapToPitch({
        position,
        origin: pads[0][across] + pitch / 2,
        pitch,
      })
    })
    for (const shift of new Set(shifts)) {
      for (const site of new Set(transverse)) {
        const at = {
          ...center,
          [across]: site,
          [along]: origin + shift * pitch,
        }
        yield landingRow({ at, vertical, turn, pads, pitch })
      }
    }
  }
}

function snapToPitch({
  position,
  origin,
  pitch,
}: {
  position: number
  origin: number
  pitch: number
}): number {
  return origin + pitch * Math.round((position - origin) / pitch + 1e-6)
}

function laneTrees(ctx: BankContext, grid: BoardGrid): Tree[] | undefined {
  const board = collectTrees(grid, [])
  if (!board) return
  grid.reset(board.padOwners, true)
  // An earlier bank owns both its drills and the full width of its wires.
  for (const trace of ctx.input.traces ?? []) {
    // During repacking, prior branches at a shared pad carry the
    // current lane's name. Never apply that alias to caller-owned copper.
    const owner =
      ctx.repacking && trace.connection_name
        ? board.treeByName.get(trace.connection_name)
        : undefined
    grid.reserveTrace(trace, owner?.id ?? -1)
  }
  const result: Tree[] = []
  for (const pin of ctx.pins) {
    const tree = board.treeByName.get(pin.connection.name)
    if (!tree) return
    // Shared electrical nets still need one path per assigned drill.
    result.push({ ...tree })
  }
  return result
}

export function* gridBanks(original: BankContext): Generator<void | GridBank> {
  const { input } = original
  if (input.layerCount !== 2) return
  const to = rowPads("to", original)
  if (!to.length) return
  if (original.outside) return yield* edgeBanks(original)
  const rows = orderedRows(to)
  if (rows && rows.pitch > original.pitch) {
    yield* arrayBanks({ original, rows, to })
    return
  }
  yield* edgeBanks(original)
}

function* arrayBanks({
  original,
  rows,
  to,
}: {
  original: BankContext
  rows: NonNullable<ReturnType<typeof orderedRows>>
  to: Pad[]
}): Generator<void | GridBank> {
  const { input } = original
  const { pads, pitch, turn } = rows
  const xs = pads.map((p) => p.x)
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (pads[0].y + pads.at(-1)!.y) / 2,
  }
  const edge = (Math.max(...xs) - Math.min(...xs) + pitch) / 2
  // A bank wider than the package needs the interstitial drill sites.
  const compact =
    !original.sharedLanding &&
    original.pitch * (pads.length - 1) < 2 * edge - 1e-6
  const ctx = compact ? original : { ...original, pitch }
  // Search just the fan, leaving two pitches beyond the outermost drill.
  const { minX, maxX, minY, maxY } = input.bounds
  const reach = ((pads.length - 1) * ctx.pitch) / 2 + edge + 2 * pitch
  const origin = rotate(center, 4 - turn)
  const bounds = {
    minX: Math.max(origin.x - reach, minX),
    maxX: Math.min(origin.x + reach, maxX),
    minY: Math.max(origin.y - reach, minY),
    maxY: Math.min(origin.y + reach, maxY),
  }
  if (!supportsGrid(input, bounds)) return
  const grid = new BoardGrid({ ...input, bounds })
  if (to.some((p) => distance(grid.point(grid.cell(p)), p) > 1e-6)) return
  const array = {
    pads,
    pitch,
    center,
    edge,
    turn,
    sharedLanding: original.sharedLanding,
    staggeredLanding: original.staggeredLanding,
  }
  if (compact) {
    const rows = yield* launchRows(ctx)
    if (!rows.length) return
    const straight = rows.filter((row) => row.straight)
    const launches = straight.length ? straight : rows
    yield createGridBank({
      ctx,
      grid,
      launches,
      landings: outsideRows({ array, pitch: ctx.pitch }),
    })
    return
  }
  const { straight, turned } = spreadLaunches(ctx)
  if (straight.length) {
    const landings = landingSites(array, rotate(straight[0].center, turn))
    yield createGridBank({ ctx, grid, launches: straight, landings })
  }
  // A folded exit can reach a different side of the array. Keep both
  // via rows at the ball pitch even when landing beyond the last ball.
  const launches = [...turned, ...(yield* launchRows(ctx))]
  if (launches.length) {
    const outside = edgeLandings({ ctx, pads: to, compact: false })
    yield createGridBank({ ctx, grid, launches, landings: outside })
    const landings = landingSites(array, rotate(launches[0].center, turn))
    yield createGridBank({ ctx, grid, launches, landings })
  }

  // Outside the ball array the row can close up to fit a narrower channel.
  // Keep the same pitch at both ends so every lane follows one spine.
  for (const spacing of [...edgePitches(original)].reverse()) {
    if (spacing >= pitch - 1e-6) continue
    const bank = { ...original, pitch: spacing }
    const { straight, turned } = spreadLaunches(bank)
    const rows = [...straight, ...turned, ...(yield* launchRows(bank))]
    if (!rows.length) continue
    const candidate = createGridBank({
      ctx: bank,
      grid,
      launches: rows,
      landings: outsideRows({
        array,
        pitch: spacing,
        approach: rotate(rows[0].center, turn),
      }),
    })
    if (candidate) yield { ...candidate, compacted: true }
  }
}

function createGridBank({
  ctx,
  grid,
  launches,
  landings,
}: Pick<GridBank, "ctx" | "grid" | "launches" | "landings">):
  | GridBank
  | undefined {
  const trees = laneTrees(ctx, grid)
  if (!trees) return
  const fixed = grid.blocked.slice()
  return {
    ctx,
    grid,
    search: new BranchSearch(grid),
    trees,
    launches,
    landings: clearLandings({ grid, fixed, landings }),
    fixed,
    starts: ctx.pins.map(({ to }) => grid.cell(to)),
  }
}

// A blocked drill rules out the entire row before corridor search.
export function* clearLandings({
  grid,
  fixed,
  landings,
}: Pick<GridBank, "grid" | "fixed" | "landings">): Generator<ViaRow> {
  for (const row of landings) {
    const clear = row.paths.every(([site]) => {
      const cell = grid.cell(site)
      return (
        cell >= 0 &&
        cell < grid.area &&
        !fixed[cell + grid.vias] &&
        distance(grid.point(cell), site) <= 1e-6
      )
    })
    if (clear) yield row
  }
}

export function* surfaceEscapes({
  bank,
  landing,
  failed,
}: {
  failed?: Set<LandingSites>
  bank: GridBank
  landing: ViaRow
}): Generator<void, Point[][] | undefined> {
  const { grid, trees, search, ctx } = bank
  const { input, pins, width, copper } = ctx
  const ends = landing.paths.map(([p]) => grid.cell(p))
  const key = ends.join(",")
  if (failed?.has(key)) return
  grid.blocked.set(bank.fixed)
  for (const [i, site] of ends.entries()) {
    grid.reserveLanding({ site, owner: trees[i].id })
    trees[i].seed = [site]
    trees[i].branches = [{ start: bank.starts[i], target: site, attached: [] }]
  }
  let negotiated = false
  for (const reverse of [false, true]) {
    const order = reverse ? trees.toReversed() : trees
    const expansionLimit = ctx.repacking
      ? Math.min(100_000, grid.area * 6)
      : undefined
    if (
      !(yield* negotiateSurface({
        search,
        trees: order,
        reverse,
        expansionLimit,
      }))
    )
      continue
    negotiated = true
    const paths = trees.map((t, i) =>
      simplify(padApproach(surfacePath(grid, t.routes[0].path), pins[i].to)),
    )
    const row = { ...landing, paths }
    if (!paths.every((p) => routedPathIsSelfClear(p, width + grid.clearance)))
      continue
    const scenes = pins.map(
      (pin) => new VectorScene(input, pin.connection, width, copper),
    )
    const index = new CopperIndex(copper)
    // Drill pitch may exceed the minimum wire-to-annulus clearance.
    const rules = { ...ctx, pitch: grid.diameter + grid.clearance }
    const frame = rowFrames(rowPads("to", ctx), rules).next().value!
    if (!rowIsClear({ row, frame, scenes, index })) continue
    return paths
  }
  if (!negotiated) failed?.add(key)
}

// The branch search works in cells. Rejoin the real pad center with a
// 45° lead into the first grid segment, keeping its heading and via fixed.
export function padApproach(path: Point[], pad: Point): Point[] {
  const [start, next] = path
  if (!next || distance(start, pad) < 1e-7) return path
  const dx = Math.sign(next.x - start.x)
  const dy = Math.sign(next.y - start.y)
  const x = pad.x - start.x
  const y = pad.y - start.y
  const along = x * dx + y * dy
  const across = Math.abs(x * dy - y * dx)
  const run = (along + across) / (dx * dx + dy * dy)
  const turn = { x: start.x + run * dx, y: start.y + run * dy }
  return [pad, turn, ...path.slice(1)]
}

function* launchRows(ctx: BankContext): Generator<void, ViaRow[]> {
  const { pitch } = ctx
  const shifts = [0]
  if (ctx.slideLaunch) {
    for (let i = 1; i <= 4; i++) shifts.push(-i * pitch, i * pitch)
  }
  return yield* findViaRows(
    { side: "from", extensions: [0, pitch, 2 * pitch], shifts },
    ctx,
  )
}

// Irregular pad rows cannot be projected onto a single package edge.
// Try both lane orders on each side, starting with the shortest escapes.
function* edgeRows(
  { pads, vertical, shift }: { pads: Pad[]; vertical: boolean; shift: boolean },
  { pitch, width, outside }: BankContext,
): Generator<ViaRow> {
  const along = vertical ? "y" : "x"
  const across = vertical ? "x" : "y"
  const slots = pads.map((pad) => pad[along])
  const center = snapToPitch({
    position: (Math.min(...slots) + Math.max(...slots)) / 2,
    origin: ((pads.length - 1) * pitch) / 2,
    pitch: width,
  })
  for (const offset of [2 * pitch, 4 * pitch]) {
    // When a surface wrap blocks a neighboring bus, move the row
    // beyond the ordinary two- and four-pitch landing positions.
    const gap = outside ? offset + 4 * pitch : offset
    // Keep the displacement small so the outer lanes can turn together.
    const offsetAlong = pitch + offset / 2
    const deltas = shift ? [-offsetAlong, offsetAlong] : [0]
    for (const side of [1, -1]) {
      const edge = Math.max(...pads.map((p) => side * p[across] + p.reach))
      const offset = side * Math.ceil((edge + gap) / width) * width
      for (const delta of deltas) {
        const at = { x: 0, y: 0 }
        at[across] = offset
        at[along] = center + delta
        const row = landingRow({ at, vertical, turn: 0, pads, pitch })
        yield row
        yield opposite(row)
      }
    }
  }
}

function* edgeLandings({
  ctx,
  pads,
  compact,
}: {
  ctx: BankContext
  pads: Pad[]
  compact: boolean
}): Generator<ViaRow> {
  // Move the entire bank sideways only if a centered row failed.
  const shifts = compact ? [false, true] : [false]
  for (const shift of shifts) {
    const rows = [
      ...edgeRows({ pads, vertical: true, shift }, ctx),
      ...edgeRows({ pads, vertical: false, shift }, ctx),
    ]
    for (const row of rows) {
      row.length = row.paths.reduce(
        (sum, [site], i) => sum + distance(site, pads[i]),
        0,
      )
    }
    if (ctx.slideLaunch && !ctx.sharedLanding) {
      const source = ctx.pins[0].from
      for (const row of rows)
        row.length += distance(source, row.center) * pads.length
    }
    yield* rows.sort((a, b) => a.length - b.length)
  }
}

// A legal minimum drill pitch can leave no space between annuli. Try
// one and two surface tracks through each gap before giving up.
export function edgePitches({ input, width, pitch }: BankContext): Set<number> {
  const pitches = new Set([pitch])
  const margin = input.defaultObstacleMargin
  const via = input.minViaPadDiameter
  if (!margin || !via || width <= 0) return pitches
  for (const tracks of [1, 2]) {
    const required = via + margin + tracks * (width + margin)
    const spacing = Math.ceil(required / width - 1e-6) * width
    if (spacing > pitch + 1e-6) pitches.add(spacing)
  }
  return pitches
}

function* edgeBanks(original: BankContext): Generator<void | GridBank> {
  // Either end can supply the launch. Keep lane order and ownership.
  const reverse = original.pins.map(({ from, to, connection }) => ({
    from: to,
    to: from,
    connection,
  }))
  for (const pitch of edgePitches(original)) {
    for (const pins of [original.pins, reverse]) {
      const ctx = { ...original, pins, pitch }
      const launches = yield* launchRows(ctx)
      if (!launches.length) continue
      const bank = edgeBank({
        ctx,
        launches,
        compact: pitch === original.pitch,
      })
      if (bank) yield bank
    }
  }
}

function edgeBank({
  ctx,
  launches,
  compact,
}: {
  ctx: BankContext
  launches: ViaRow[]
  compact: boolean
}): GridBank | undefined {
  const { pitch, width, input } = ctx
  const cells = pitch / width
  if (Math.abs(cells - Math.round(cells)) > 1e-6) return
  const pads = rowPads("to", ctx)
  if (!pads.length) return
  const xs = pads.map((p) => p.x)
  const ys = pads.map((p) => p.y)
  const span = (pads.length - 1) * pitch
  const margin =
    span / 2 +
    (ctx.outside ? 8 : 5) * pitch +
    Math.max(...pads.map((p) => p.reach))
  const bounds = {
    minX:
      Math.ceil(Math.max(input.bounds.minX, Math.min(...xs) - margin) / width) *
      width,
    maxX:
      Math.floor(
        Math.min(input.bounds.maxX, Math.max(...xs) + margin) / width,
      ) * width,
    minY:
      Math.ceil(Math.max(input.bounds.minY, Math.min(...ys) - margin) / width) *
      width,
    maxY:
      Math.floor(
        Math.min(input.bounds.maxY, Math.max(...ys) + margin) / width,
      ) * width,
  }
  if (!supportsGrid(input, bounds)) return
  const grid = new BoardGrid({ ...input, bounds })
  return createGridBank({
    ctx,
    grid,
    launches,
    landings: edgeLandings({ ctx, pads, compact }),
  })
}
