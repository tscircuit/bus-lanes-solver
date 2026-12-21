import { bridgeLanding } from "./bridge-landing"
import { bevel } from "./bevel"
import { toBoard, toGrid } from "./field"
import type {
  BallField,
  Point,
  Trace,
  BankContext,
  PlacedBank,
  SiteSearch,
  Leg,
  Search,
  Rail,
} from "./model"
import type { RepairedBusDogbones } from "../repair-bus-dogbones"
import { withCopper, wireBank } from "../reconnect-bank"
import { siteSearch, routeSites } from "../route-site-row"
import { offsetPath } from "../coupled-pair-routing"

export function groupRails(
  lines: Leg[],
  context: BallField,
): Rail[] | undefined {
  const { banks } = context

  // Every pin must have exactly one lead. Index them once in bank order.
  const pinCount = banks.reduce((sum, bank) => sum + bank.pins.length, 0)
  if (lines.length !== pinCount || banks.some((bank) => bank.pins.length < 2))
    return

  const rows = banks.map((bank) => new Array<Leg>(bank.pins.length))
  for (const lead of lines) {
    const { i, j } = lead
    if (!banks[i]?.pins[j] || !lead.path.length || rows[i][j]) return
    rows[i][j] = lead
  }

  return banks.map((bank, i) => {
    const selected = rows[i]
    const approaches = selected.map((t) =>
      bevel(t.path, context).map((p) => toBoard(p, context)),
    )
    const sites = approaches.map((a) => a.at(-1)!)
    const horizontal = sites[0].x === sites[1].x
    const pitch = Math.hypot(sites[0].x - sites[1].x, sites[0].y - sites[1].y)
    const a = toGrid(bank.pins[0].from, context),
      b = toGrid(bank.pins.at(-1)!.from, context)
    return {
      i,
      bank: { ...bank, pitch },
      approaches,
      sites,
      horizontal,
      origin: [Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)],
    }
  })
}

function spread(
  { row, x }: { row: Rail; x: number },
  context: BallField,
): Point[] {
  return row.sites.map((p) =>
    row.horizontal
      ? { x: toBoard([x, 0], context).x, y: p.y }
      : { x: p.x, y: toBoard([0, x], context).y },
  )
}

function straightPaths(
  { row, x }: { row: Rail; x: number },
  context: BallField,
): Point[][] {
  return spread({ row, x }, context).map((s, j) => [s, row.sites[j]])
}

// While searching one launch, reserve the other banks' approaches and
// planned drills. The short wire only reserves space at a future launch.
// placeRail assembles every accepted bank again from its complete paths.
function landingOnly(
  { r, x }: { r: Rail; x: number },
  context: BallField,
): RepairedBusDogbones | undefined {
  const { input } = context

  const paths = straightPaths({ row: r, x }, context)
  return wireBank({
    input: r.bank.input,
    bank: r.bank,
    paths,
    landing: r.approaches,
    launch: paths.map(([p]) => [{ ...p, x: p.x + input.minTraceWidth }, p]),
  })
}

export const fromPad = { fromPads: true, dense: false, rotate: 0 }
export const fromDenseRow = { fromPads: false, dense: true, rotate: 0 }
export const fromDensePad = { fromPads: true, dense: true, rotate: 0 }
export const rotateRow = { fromPads: false, dense: false, rotate: 2 }
export const rotatePad = { fromPads: true, dense: false, rotate: 2 }

export function* routeLaunch({
  state,
  sites,
  options = {},
}: {
  state: SiteSearch
  sites: Point[]
  options?: Search
}): Generator<void, Point[][] | undefined> {
  for (const mode of options.modes ?? [fromPad, fromDenseRow]) {
    const trial = {
      dense: mode.dense,
      rotate: mode.rotate,
      conflicts: Infinity,
      passes: options.passes || 36,
      heuristic: 1.32,
    }
    const launch = yield* routeSites({
      state,
      sites,
      trial,
      fromPads: mode.fromPads,
      expansions: options.limit || 1800000,
    })

    if (launch) return launch
    if (trial.conflicts === Infinity) return
  }
}

function placeRail({
  placed,
  r,
  paths,
  launch,
}: {
  placed: PlacedBank[]
  r: Pick<Rail, "bank" | "approaches">
  paths: Point[][]
  launch: Point[][]
}): boolean {
  const { bank, approaches } = r
  const request = bank.input
  const plan = wireBank({
    input: withCopper(request, placed),
    bank,
    paths,
    launch,
    landing: approaches,
  })
  if (!plan) return false
  placed.push({ plan, request })
  return true
}

function reservations(
  {
    rows,
    ends,
    placed,
    exclude,
  }: { rows: Rail[]; ends: number[]; placed: PlacedBank[]; exclude: Rail[] },
  context: BallField,
): Trace[] {
  return rows.flatMap((r) => {
    if (placed.some((p) => p.request === r.bank.input)) return []
    const plan = landingOnly({ r, x: ends[r.i] }, context)
    if (!plan) return []
    return plan.escapes.filter((_, j) => j % 2 || !exclude.includes(r))
  })
}

function launchSearch(
  {
    placed,
    rows,
    ends,
    r,
    options = {},
  }: {
    placed: PlacedBank[]
    rows: Rail[]
    ends: number[]
    r: Rail
    options?: Search
  },
  context: BallField,
): SiteSearch | undefined {
  const fixed = reservations({ rows, ends, placed, exclude: [r] }, context)
  const board = withCopper(r.bank.input, placed)
  const pads = r.bank.pins.map((p) => p.from)
  const bounds = options.bounds || [
    ...spread({ row: r, x: ends[r.i] }, context),
  ]
  const state = siteSearch({
    input: { ...board, traces: (board.traces ?? []).concat(fixed) },
    pads: pads.concat(bounds.map((p) => ({ ...p, layer: "top" }))),
    margin: options.margin || 12,
  })
  if (!state) return
  state.pads = pads
  return state
}

export function* routeRail(
  {
    placed,
    rows,
    ends,
    r,
    options = {},
  }: {
    placed: PlacedBank[]
    rows: Rail[]
    ends: number[]
    r: Rail
    options?: Search
  },
  context: BallField,
): Generator<void, number | undefined> {
  const state = launchSearch({ placed, rows, ends, r, options }, context)
  if (!state) return
  const start = ends[r.i]
  for (let k = 0; k < (options.attempts || 12); k++) {
    const x = start + k * (options.step || -1)
    const sites = spread({ row: r, x }, context)
    if (!landingOnly({ r, x }, context)) continue
    const launch = yield* routeLaunch({ state, sites, options })
    if (!launch) continue
    if (
      placeRail({
        placed,
        r,
        paths: straightPaths({ row: r, x }, context),
        launch,
      })
    )
      return x
  }
}

export function* weave(
  {
    placed,
    rows,
    ends,
    group,
  }: { placed: PlacedBank[]; rows: Rail[]; ends: number[]; group: Rail[] },
  context: BallField,
): Generator<void, true | undefined> {
  const { input } = context

  const base = withCopper(input, placed)
  const fixed = reservations({ rows, ends, placed, exclude: group }, context)
  const state = siteSearch({
    input: { ...base, traces: (base.traces ?? []).concat(fixed) },
    pads: group.flatMap((r) => r.bank.pins.map((p) => p.from)),
    margin: 24,
  })
  if (!state) return
  const paths = group.map((r) =>
    straightPaths({ row: r, x: ends[r.i] }, context),
  )
  const launch = yield* routeLaunch({
    state,
    sites: paths.flatMap((p) => p.map((a) => a[0])),
    options: {
      modes: [fromDenseRow, rotateRow, fromPad],
      limit: 6100000,
      passes: 42,
    },
  })
  if (!launch) return
  const extra = placed.slice()
  for (const [i, r] of group.entries()) {
    if (
      !placeRail({
        placed: extra,
        r,
        paths: paths[i],
        launch: launch.splice(0, r.sites.length),
      })
    )
      return
  }
  placed.push(...extra.slice(placed.length))
  return true
}

export function* routeAbove(
  {
    placed,
    rows,
    ends,
    r,
    laneEnd,
    leftBound,
  }: {
    placed: PlacedBank[]
    rows: Rail[]
    ends: number[]
    r: Rail
    laneEnd: number
    leftBound: number
  },
  context: BallField,
): Generator<void, true | undefined> {
  const state = launchSearch(
    { placed, rows, ends, r, options: { bounds: [], margin: 20 } },
    context,
  )
  if (!state) return
  const low = toGrid(r.sites[0], context)[1]
  const high = low + 8
  const pitch = r.bank.pitch
  const count = r.sites.length
  const side = laneEnd + 2 * (count - 1)
  for (let k = 0; k <= 4; k++) {
    const x = side - k * 4
    const sites = r.sites.map((_, i) => toBoard([x, high + i * 4], context))
    const launch = yield* routeLaunch({ state, sites })
    if (!launch) continue
    for (let d = leftBound; d >= leftBound - 24; d -= 2) {
      const radius = (high - low) / 2 - 1
      const spine = [
        r.sites[0],
        toBoard([d, low], context),
        toBoard([d - radius, low + radius], context),
        toBoard([d - radius, high - radius], context),
        toBoard([d, high], context),
        sites[0],
      ]
      const paths = sites.map((_, i) => offsetPath(spine, i * pitch).reverse())
      if (placeRail({ placed, r, paths, launch })) return true
    }
  }
}

export function* routeBelow(
  {
    placed,
    rows,
    ends,
    r,
    yCross,
  }: {
    placed: PlacedBank[]
    rows: Rail[]
    ends: number[]
    r: Rail
    yCross: number
  },
  context: BallField,
): Generator<void, true | undefined> {
  const { unit } = context

  const pitch = r.bank.pitch / unit
  const start = r.sites.at(-1)!
  const xMin = toGrid(start, context)[0]
  const len = r.sites.length
  const y = yCross - 3
  const x0 = r.origin[0] + 2 * pitch * len
  const state = launchSearch(
    {
      placed,
      rows,
      ends,
      r,
      options: {
        margin: 16,
        bounds: [toBoard([x0, y - pitch * len], context)],
      },
    },
    context,
  )
  if (!state) return
  for (let k = 0; k < 8; k++) {
    const x = x0 + k
    const sites = r.sites.map((_, j) =>
      toBoard([x, y + pitch * (j + 1 - len)], context),
    )
    const launch = yield* routeLaunch({
      state,
      sites,
      options: {
        limit: 4800000,
        passes: 60,
      },
    })
    if (!launch) continue
    for (const h of [4, 6, 10, 3]) {
      const base = [
        start,
        toBoard([xMin, y + h], context),
        toBoard([xMin - h, y], context),
        sites.at(-1)!,
      ]
      const paths = sites.map((_, i) =>
        offsetPath(base, (len - 1 - i) * r.bank.pitch).reverse(),
      )
      if (placeRail({ placed, r, paths, launch })) return true
    }
  }
}

export function* placeBridge(
  {
    placed,
    bank,
    bounds,
  }: { placed: PlacedBank[]; bank: BankContext; bounds: number[] },
  context: BallField,
): Generator<void, true | undefined> {
  const { input, unit } = context

  const pads = bank.pins.map((p) => p.to)
  const board = withCopper(bank.input, placed)
  const owners = new Map(bank.pins.map((p, i) => [p.connection.name, i + 1]))
  const span = bank.pins.length
  const gap = Math.ceil(
    (input.minViaPadDiameter! + input.defaultObstacleMargin!) / unit - 1e-6,
  )
  const reach = turnBound({ bank, bounds }, context)
  if (reach <= 0) return
  const height =
    gap *
    (Math.floor(
      Math.max(...bank.pins.map((p) => toGrid(p.from, context)[1])) / gap,
    ) +
      span)
  // Both ends need enough space to reach the entire drill row, including
  // the turn outside the farthest via. Compute that span in board units.
  const from = bank.pins.map((p) => p.from)
  const ys = [...from, ...pads].map((p) => p.y)
  const low = toBoard([0, height], context).y
  const high = toBoard([0, height + (span - 1) * gap], context).y
  const margin = Math.ceil(
    Math.max(high, ...ys) - Math.min(low, ...ys) + context.pitch,
  )
  const target = siteSearch({ input: board, pads, margin, owners })
  const source = siteSearch({ input: board, pads: from, margin })
  if (!source || !target) return
  // Try the landing row just beyond the package edge first, then
  // neighboring columns in pitch order up to a full bank width away.
  const edge = Math.ceil((-Math.min(...bounds) - reach) / gap)
  const columns = Array.from({ length: span + edge }, (_, i) => i)
  columns.sort((a, b) => Math.abs(a - edge) - Math.abs(b - edge))
  const options = {
    modes: [rotatePad, fromPad, fromDenseRow, rotateRow],
    limit: 4700000,
    passes: 68,
  }
  // Each landing depends only on the fixed board and its own column.
  // A different launch changes the straight span, not the pad escape.
  type LandingColumn = number
  const landings = new Map<LandingColumn, Point[][]>()
  for (let i = 0; i <= Math.floor(span / 2); i++) {
    const src = bridgeSites(
      { x: reach - i * gap, count: pads.length, height, gap },
      context,
    )
    const launch = yield* routeLaunch({ state: source, sites: src, options })
    if (!launch) continue
    const firstLaunch = landings.size === 0
    for (const n of firstLaunch ? columns : landings.keys()) {
      let approach = landings.get(n)
      if (!approach) {
        const dst = bridgeSites(
          { x: -reach - n * gap, count: pads.length, height, gap },
          context,
        )
        approach = yield* routeLaunch({ state: target, sites: dst, options })
        if (!approach && n === edge) {
          approach = yield* bridgeLanding({ state: target, sites: dst })
        }
        if (!approach) continue
        landings.set(n, approach)
      }
      const ends = approach.map((path) => path.at(-1)!)
      const rise = ends[0].y - src[0].y
      let starts = src
      let entry = launch
      if (Math.abs(rise) > 1e-6) {
        starts = src.map((p) => ({ x: p.x, y: p.y + rise }))
        const shifted = yield* routeLaunch({
          state: source,
          sites: starts,
          options,
        })
        if (!shifted) continue
        entry = shifted
      }
      if (
        placeRail({
          placed,
          r: { bank, approaches: approach },
          paths: starts.map((a, j) => [a, ends[j]]),
          launch: entry,
        })
      )
        return true
    }
    if (!landings.size) return
  }
}

function turnBound(
  { bank, bounds }: { bank: BankContext; bounds: number[] },
  context: BallField,
): number {
  const { unit } = context

  return Math.floor(-Math.min(...bounds) - bank.pitch / unit - 1)
}

function bridgeSites(
  {
    x,
    count,
    height,
    gap,
  }: { x: number; count: number; height: number; gap: number },
  context: BallField,
): Point[] {
  return Array.from({ length: count }, (_, j) =>
    toBoard([x, height + j * gap], context),
  )
}
