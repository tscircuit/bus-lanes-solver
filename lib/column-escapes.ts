import { splitColumnGates, type ColumnField } from "./interlocking-columns"
import {
  branchApproaches,
  turnOutsideColumn,
  trimChannel,
} from "./column-channels"
import { returnColumns } from "./column-return"
import { columnWindow } from "./column-window"
import type { RoutedRow } from "./corner-rows"
export function* columnEscapes(
  field: ColumnField,
): Generator<void, RoutedRow[] | undefined> {
  const routes = yield* splitColumnGates(field)
  if (!routes) return
  const { prefix, through, opposite, branch, depth, outside, space } = field
  const near = routes.slice(0, prefix)
  const side = routes.slice(prefix, prefix + outside.sites.length)
  const back = routes.slice(-depth)
  const middle = through.bank.pins
    .slice(prefix, prefix + depth)
    .map(({ to }, i) => [to, through.sites[prefix + i]])
  const outer = turnOutsideColumn(field)
  const start = columnWindow({ field, side, near })
  if (
    start === undefined ||
    !returnColumns({ field, near, back, outer, start })
  )
    return
  const channels = [
    near.concat(middle, outer),
    side,
    back,
    branchApproaches(field),
  ]
  return [through, outside, opposite, branch].map((r, i) => ({
    ...r,
    approaches: channels[i].map((path) => trimChannel(path, space)),
  }))
}
