import type { RepairedBusDogbones } from "../repair-bus-dogbones"
import type { BallField, PlacedBank, SimpleRouteJson } from "./model"
import { findPadArray } from "./pad-array"
import {
  fieldMembers,
  fieldFrames,
  prepareField,
  restoreField,
} from "./field-frame"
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
  if (requests.length < 3) return
  const array = findPadArray(input)
  if (!array) return
  const members = fieldMembers({ input, requests, array })
  if (!members) return
  for (const frame of fieldFrames(input)) {
    const setup = prepareField({ input, requests, array, frame, members })
    const context = ballGrid(setup, setup.array)
    if (!context) return
    const placed = yield* routeField(context)
    if (!placed) continue
    const solved = restoreField({ input, frame, placed, members })
    if (solved) return solved
  }
}

function* routeField(
  context: BallField,
): Generator<void, PlacedBank[] | undefined> {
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
  return yield* finishConnectorRows(bundle)
}
