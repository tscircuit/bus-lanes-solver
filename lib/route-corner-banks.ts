import { sharedPadTraces } from "./assemble-bank"
import type { CornerField } from "./corner-banks"
import { escapeCorner, type RoutedRow } from "./corner-rows"
import { extendFieldRow } from "./extend-field-row"
import { foldedRuns } from "./folded-bus-runs"
import { packageBank } from "./route-bus-bank"
import { finishBanks } from "./route-field-banks"
import { meanPoint } from "./route-site-row"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { SimpleRouteJson } from "./types"

function priority(row: RoutedRow, field: CornerField): number {
  const { bank, sites } = row
  if (bank.input === field.cross.input) return 0
  if (bank.input === field.through.input) return 2
  const { side, high, low } = field
  if (bank.pins[0].to[side] === low[side]) return 1
  const source = meanPoint(bank.pins.map((p) => p.from))
  if ((source[side] - sites[0][side]) * (high[side] - low[side]) < 0) return 3
  return 4
}

export function* routeCornerBanks(
  input: SimpleRouteJson,
  field: CornerField,
): Generator<void, RepairedBusDogbones | undefined> {
  const rows = yield* escapeCorner(input, field)
  if (!rows) return
  const plans: RepairedBusDogbones[] = []
  const connections: SimpleRouteJson["connections"] = []
  for (const row of rows.sort(
    (a, b) => priority(a, field) - priority(b, field),
  )) {
    const request = row.bank.input
    const traces = sharedPadTraces({
      request,
      connections,
      traces: plans.flatMap((p) => [...p.traces, ...p.escapes]),
    })
    const context = packageBank({ ...request, traces })
    if (!context) return
    const bank = { ...context, pitch: row.bank.pitch }
    const reserved = rows
      .filter((other) => other !== row)
      .flatMap((other) => other.sites)
    const order = priority(row, field)
    let runs
    if (order === 2 || order === 3) runs = foldedRuns(row)
    const plan = yield* extendFieldRow({
      ...row,
      bank,
      reserved,
      runs,
      bend: order === 1 || order >= 4,
    })
    if (!plan) return
    plans.push(plan)
    connections.push(...request.connections)
  }
  const group = {
    ...input,
    connections,
    buses: rows.flatMap((r) => r.bank.input.buses!),
  }
  return finishBanks(group, plans)
}
