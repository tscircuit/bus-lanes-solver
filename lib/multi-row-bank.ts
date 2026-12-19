import { BoardGrid, type Cell } from "./board-branches/board-grid"
import { BranchSearch } from "./board-branches/branch-search"
import { surfacePath } from "./board-branches/branch-traces"
import { collectTrees, type Tree } from "./board-branches/connection-trees"
import { negotiateSurface } from "./board-branches/negotiate-branches"
import { supportsGrid } from "./board-branches/route-board-branches"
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
import { compactFan, type Pad, type ViaRow } from "./project-via-rows"
import { routedPathIsSelfClear } from "./length-tuning"
import type { Point } from "./types"

interface GridBank {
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

function spreadLaunches(ctx: BankContext): ViaRow[] {
  const pads = rowPads("from", ctx)
  if (!pads.length) return []
  const scenes = ctx.pins.map(
    (pin) => new VectorScene(ctx.input, pin.connection, ctx.width, ctx.copper),
  )
  const index = new CopperIndex(ctx.copper)
  const launches: ViaRow[] = []
  for (const frame of rowFrames(pads, ctx)) {
    if (frame.order < 0 || frame.pads.some((p) => p.axis !== "x")) continue
    const row = compactFan(frame)
    if (rowIsClear({ row, frame, scenes, index })) launches.push(row)
  }
  return launches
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
  pads: Point[]
  pitch: number
  turn: number
  center: Point
  edge: number
}

// When the entire via bank fits along the edge of the array, the
// connector can keep its normal drill pitch. Put the row outside the
// balls and negotiate only the individual escapes on the package layer.
function* outsideRows(array: BallArray, pitch: number): Generator<ViaRow> {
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
    for (const offset of [...distances, ...distances.map((x) => -x)]) {
      for (const shift of [0, -pitch, pitch]) {
        const at = {
          ...center,
          [across]: center[across] + offset,
          [along]: center[along] + shift,
        }
        const row = landingRow({ at, vertical, turn, pads, pitch })
        yield row
        yield opposite(row)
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
    const sites = vertical
      ? [-edge, 0, -pitch, pitch, edge]
      : [pitch / 2, -pitch / 2, -edge, edge]
    const shifts = vertical ? [0, -1, -2, 1] : [alignment, 0, -1, 1]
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
  if (!board || board.trees.length !== ctx.pins.length) return
  grid.reset(board.padOwners, true)
  const result: Tree[] = []
  for (const pin of ctx.pins) {
    const tree = board.treeByName.get(pin.connection.name)
    if (!tree || tree.terminals.size !== 2) return
    result.push(tree)
  }
  return result
}

export function* prepareGridBank(
  original: BankContext,
): Generator<void, GridBank | undefined> {
  const { input } = original
  if (input.layerCount !== 2 || input.traces?.length) return
  const to = rowPads("to", original)
  if (!to.length) return
  const rows = orderedRows(to)
  if (!rows || rows.pitch <= original.pitch) return
  const { pads, pitch, turn } = rows
  const xs = pads.map((p) => p.x)
  const center = {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: (pads[0].y + pads.at(-1)!.y) / 2,
  }
  const edge = (Math.max(...xs) - Math.min(...xs) + pitch) / 2
  // A bank wider than the package needs the interstitial drill sites.
  const compact = original.pitch * (pads.length - 1) < 2 * edge - 1e-6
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
  let launches: ViaRow[]
  if (compact) {
    const rows = yield* findViaRows(
      { side: "from", extensions: [0, ctx.pitch, 2 * ctx.pitch], shifts: [0] },
      ctx,
    )
    // Keep a direct exit where it fits. Folded headers may need a bend
    // before the shared via row to clear the other connector pads.
    launches = rows.filter((row) => row.straight)
    if (!launches.length) launches = rows
  } else {
    launches = spreadLaunches(ctx)
  }
  if (!launches.length) return
  const grid = new BoardGrid({ ...input, bounds })
  const trees = laneTrees(ctx, grid)
  if (!trees) return
  if (to.some((p) => distance(grid.point(grid.cell(p)), p) > 1e-6)) return
  const search = new BranchSearch(grid)
  const array = { pads, pitch, center, edge, turn }
  const landings = compact
    ? outsideRows(array, ctx.pitch)
    : landingSites(array, rotate(launches[0].center, turn))
  return {
    ctx,
    grid,
    search,
    trees,
    launches,
    landings,
    fixed: grid.blocked.slice(),
    starts: to.map((p) => grid.cell(p)),
  }
}

export function* surfaceEscapes({
  bank,
  landing,
}: {
  bank: GridBank
  landing: ViaRow
}): Generator<void, Point[][] | undefined> {
  const { grid, trees, search, ctx } = bank
  const { input, pins, width, copper } = ctx
  const ends = landing.paths.map(([p]) => grid.cell(p))
  if (
    ends.some(
      (e, i) =>
        e < 0 ||
        e >= grid.area ||
        bank.fixed[e + grid.vias] ||
        distance(grid.point(e), landing.paths[i][0]) > 1e-6,
    )
  )
    return
  grid.blocked.set(bank.fixed)
  for (const [i, site] of ends.entries()) {
    grid.reserveLanding({ site, owner: trees[i].id })
    trees[i].seed = [site]
    trees[i].branches = [{ start: bank.starts[i], target: site, attached: [] }]
  }
  const scenes = pins.map(
    (pin) => new VectorScene(input, pin.connection, width, copper),
  )
  const index = new CopperIndex(copper)
  // Drill pitch may exceed the minimum wire-to-annulus clearance.
  const rules = { ...ctx, pitch: grid.diameter + grid.clearance }
  const frame = rowFrames(rowPads("to", ctx), rules).next().value!
  for (const reverse of [false, true]) {
    const order = reverse ? trees.toReversed() : trees
    if (!(yield* negotiateSurface({ search, trees: order, reverse }))) continue
    const paths = trees.map((t) =>
      simplify(surfacePath(grid, t.routes[0].path)),
    )
    const row = { ...landing, paths }
    if (!paths.every((p) => routedPathIsSelfClear(p, width + grid.clearance)))
      continue
    if (!rowIsClear({ row, frame, scenes, index })) continue
    return paths
  }
}
