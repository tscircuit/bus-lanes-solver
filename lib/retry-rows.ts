import {
  adjacentRows,
  sideTaps,
  type EdgeLayout,
  type Approach,
} from "./blocked-rows"
import { escapeRows, type RoutedRow } from "./corner-rows"
import { extendFieldRow, translatedRuns } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { packageBank } from "./route-bus-bank"
import { finishBanks } from "./route-field-banks"
import { freeEnd, withCopper } from "./route-package-rows"
import { returnRuns } from "./turned-bus-runs"
import type { SimpleRouteJson, Point } from "./types"

function blockedEdges(
  banks: BankContext[],
  pending: BankContext[],
): EdgeLayout[] {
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
  if (approach === "free") return yield* freeEnd(row, true)
  let runs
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
  const traces = placed.flatMap(({ plan }) => [...plan.traces, ...plan.escapes])
  const { rows, layout, order } = group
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
