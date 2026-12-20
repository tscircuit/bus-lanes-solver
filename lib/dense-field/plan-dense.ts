import { signalWidth, type RepairedBusDogbones } from "../repair-bus-dogbones"
import type { SimpleRouteJson } from "./model"
import { ballGrid } from "./input"
import { columnGroups } from "./field"
import { planColumns } from "./columns"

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
}
