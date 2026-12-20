import type { PlannedRow } from "./channel-rows"
import { escapeRows } from "./corner-rows"
import { extendFieldRow } from "./extend-field-row"
import { freeEnd } from "./route-package-rows"
import { packageBank } from "./route-bus-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { SimpleRouteJson } from "./types"

export function* routePlannedRow(
  input: SimpleRouteJson,
  planned: PlannedRow,
): Generator<void, RepairedBusDogbones | undefined> {
  const bank = packageBank(input)
  if (!bank) return
  const sites = planned.sites
  if (planned.approaches)
    return yield* freeEnd({ bank, sites, approaches: planned.approaches }, true)
  const routes = yield* escapeRows({
    input,
    rows: [{ bank, sites }],
    layout: "dense",
    margin: 40 * bank.pitch,
  })
  if (!routes) return
  return yield* extendFieldRow({
    ...routes[0],
    reserved: [],
    bend: planned.bend ?? false,
  })
}
