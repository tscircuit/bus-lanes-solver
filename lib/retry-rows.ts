import { sharedPadTraces } from "./assemble-bank"
import { branchRows } from "./branch-rows"
import { crossingRows } from "./crossing-rows"
import {
  type Approach,
  adjacentRows,
  type EdgeLayout,
  sideTaps,
} from "./blocked-rows"
import { escapeRows, type RoutedRow } from "./corner-rows"
import { cornerTaps } from "./corner-taps"
import {
  extendFieldRow,
  type OffsetRun,
  translatedRuns,
} from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { packageBank } from "./route-bus-bank"
import { finishBanks, landsOnBalls } from "./route-field-banks"
import { freeEnd, withCopper } from "./route-package-rows"
import { returnRuns } from "./turned-bus-runs"
import type { Point, SimpleRouteJson } from "./types"
import { wrappedField } from "./wrapped-field"

function wrappedEdges(
  banks: BankContext[],
  pending: BankContext[],
): EdgeLayout[] {
  const groups: EdgeLayout[] = []
  const field = wrappedField(banks.filter((b) => landsOnBalls(b.input)))
  if (field) groups.push(field)
  for (const bank of banks) {
    const corner = cornerTaps(bank, banks)
    if (!corner) continue
    groups.push(corner)
    break
  }
  const covered = new Set(
    groups.flatMap((group) => group.rows.map((r) => r.bank.input)),
  )
  if (pending.every((b) => covered.has(b.input))) return groups
  return []
}

function blockedEdges(
  banks: BankContext[],
  pending: BankContext[],
): EdgeLayout[] {
  if (!pending.length) return []
  const wrapped = wrappedEdges(banks, pending)
  if (wrapped.length) return wrapped
  const groups: EdgeLayout[] = []
  for (const bank of banks) {
    const group = sideTaps(bank, banks, pending)
    if (!group) continue
    groups.push(group)
    break
  }
  const open = pending.filter(
    (b) => !groups[0]?.rows.some((r) => r.bank.input === b.input),
  )
  if (!open.length) return groups
  if (open.length !== 2) return []
  const [a, b] = open
  const pair = adjacentRows(a, b) ?? adjacentRows(b, a)
  if (!pair) return []
  return [...groups, pair]
}

function* extendRow({
  row,
  approach,
  reserved,
}: {
  row: RoutedRow
  approach: Approach
  reserved: Point[]
}): Generator<void, RepairedBusDogbones | undefined> {
  if (approach === "extended") return yield* freeEnd(row, "extended")
  if (approach === "free") return yield* freeEnd(row, true)
  if (approach === "wide") return yield* freeEnd(row)
  let runs: Generator<OffsetRun> | undefined
  if (approach === "return") runs = returnRuns(row)
  if (approach === "translate")
    runs = translatedRuns({ ...row, unit: 2 * row.bank.width })
  const plan = yield* extendFieldRow({
    ...row,
    reserved,
    bend: approach === "turn",
    runs,
  })
  if (plan) return plan
  return yield* freeEnd(row, true)
}

// Keep unaffected banks fixed. Finish all the copper on each edge before
// planning the next escape fan, including traces that cross its package.
function* appendEdge({
  input,
  group,
  placed,
}: {
  input: SimpleRouteJson
  group: EdgeLayout
  placed: PlacedBank[]
}): Generator<void, boolean> {
  const { rows, layout, order } = group
  const traces = sharedPadTraces({
    request: {
      ...input,
      connections: rows.flatMap((r) => r.bank.input.connections),
    },
    connections: placed.flatMap((p) => p.request.connections),
    traces: placed.flatMap(({ plan }) => [...plan.traces, ...plan.escapes]),
  })
  const routes = yield* escapeRows({
    input: { ...input, traces },
    rows,
    layout,
    margin: 40 * (input.minViaPadDiameter! + input.defaultObstacleMargin!),
  })
  if (!routes) return false
  const pending = new Set(rows)
  for (const { row, approach } of order) {
    if (!pending.delete(row)) return false
    const view = withCopper(
      routes[rows.indexOf(row)],
      placed.map((p) => p.plan),
      placed.flatMap((p) => p.request.connections),
    )
    if (!view) return false
    const reserved = Array.from(pending).flatMap((r) => r.sites)
    const plan = yield* extendRow({ row: view, approach, reserved })
    if (!plan) return false
    placed.push({ request: row.bank.input, plan })
  }
  return !pending.size
}

export function* routeBlocked({
  input,
  requests,
  placed,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  placed: PlacedBank[]
}): Generator<void, RepairedBusDogbones | undefined> {
  const banks: BankContext[] = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const pending = banks.filter(
    (b) => !placed.some((p) => p.request === b.input),
  )
  const groups = blockedEdges(banks, pending)
  if (!groups.length) return
  const moving = new Set(groups.flatMap((g) => g.rows.map((r) => r.bank.input)))
  const keep = placed.filter((p) => !moving.has(p.request))
  for (const group of groups) {
    if (!(yield* appendEdge({ input, group, placed: keep }))) return
  }
  if (
    new Set(keep.map((p) => p.request)).size !== requests.length ||
    keep.length !== requests.length
  )
    return
  return finishBanks(
    input,
    keep.map((b) => b.plan),
  )
}

export function* routeBranchRows({
  input,
  requests,
  placed,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  placed: PlacedBank[]
}): Generator<
  void,
  { placed: PlacedBank[]; pending: SimpleRouteJson[] } | undefined
> {
  const banks: BankContext[] = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const open = banks.filter((b) => !placed.some((p) => p.request === b.input))
  const branches = branchRows({ banks, pending: open, placed })
  if (!branches) return
  const groups = [...branches]
  for (const bank of open) {
    const crossing = crossingRows(banks, bank)
    if (crossing) groups.push(...crossing)
  }
  const moving = new Set(groups.flatMap((g) => g.rows.map((r) => r.bank.input)))
  const keep = placed.filter((p) => !moving.has(p.request))
  // Leave buried contacts until the escape rows around them have been reserved.
  const buried = branches[1].rows[1].bank.pins.map((p) => p.to)
  const xs = buried.map((p) => p.x),
    ys = buried.map((p) => p.y)
  const margin =
    Math.min(
      Math.max(...xs) - Math.min(...xs),
      Math.max(...ys) - Math.min(...ys),
    ) / 2
  const fixed = keep.filter(
    (p) =>
      !p.request.connections.every((c) => {
        const pad = c.pointsToConnect[1]
        return (
          pad.x >= Math.min(...xs) - margin &&
          pad.x <= Math.max(...xs) + margin &&
          pad.y >= Math.min(...ys) - margin &&
          pad.y <= Math.max(...ys) + margin
        )
      }),
  )
  for (const group of groups)
    if (!(yield* appendEdge({ input, group, placed: fixed }))) return
  const pending = requests.filter((r) => !fixed.some((p) => p.request === r))
  return { placed: fixed, pending }
}
