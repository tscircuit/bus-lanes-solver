import { signalWidth, type RepairedBusDogbones } from "../repair-bus-dogbones"
import type { SimpleRouteJson } from "./model"
import { ballGrid } from "./input"
import { columnGroups } from "./field"
import { planColumns } from "./columns"

import { branchGroups } from "./crown"
import { planBranchLeads } from "./braid"
import { checkLeads } from "./turn"
import { connectRows } from "./crossbar"
import { spreadCrossing } from "./spread"
import { outerJoin, overlap } from "./overlap"
import { finishConnectorRows } from "./straight"

export function* planDense(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  if (
    input.connections.some(
      (connection) => signalWidth(input, connection) !== input.minTraceWidth,
    )
  )
    return
  const context = ballGrid({ input, requests })
  if (!context) return
  const columns = columnGroups(context)
  if (columns) return yield* planColumns(columns, context)

  const groups = branchGroups(context)
  if (!groups) return
  const lines = yield* planBranchLeads(groups, context)
  if (!lines || !checkLeads(lines, context)) return
  const bundle = yield* connectRows({ lines, groups }, context)
  if (!bundle || !(yield* spreadCrossing(bundle, context))) return
  if (!(yield* outerJoin(bundle, context))) return
  if (!(yield* overlap(bundle, context))) return
  return yield* finishConnectorRows({ input, bundle })
}
