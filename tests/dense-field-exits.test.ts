import { expect, test } from "bun:test"
import { gunzipSync } from "node:zlib"
import { planBranchLeads } from "../lib/dense-field/braid"
import { branchGroups } from "../lib/dense-field/crown"
import {
  fieldFrames,
  fieldMembers,
  prepareField,
} from "../lib/dense-field/field-frame"
import { ballGrid } from "../lib/dense-field/input"
import { findPadArray } from "../lib/dense-field/pad-array"
import { checkLeads } from "../lib/dense-field/turn"
import type { SimpleRouteJson } from "../lib/types"
import buses from "../repros/srj13/08-buses.json"

test("SRJ13-08 shares its corner across both rows with the terminals and buses reversed", async (): Promise<void> => {
  const file = Bun.file(
    new URL("./fixtures/srj13-08/example-08.json.gz", import.meta.url),
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(await file.bytes()).toString(),
  )
  const names = new Set(buses.flatMap((b) => b.connectionNames))
  const connections = board.connections.filter((c) => names.has(c.name))
  for (const c of connections) c.pointsToConnect.reverse()
  const input = {
    ...board,
    connections,
    buses: buses.toReversed(),
    minTraceWidth: 0.099,
  }
  const byName = new Map(connections.map((c) => [c.name, c]))
  const requests = input.buses
    .map((bus) => ({
      ...input,
      buses: [bus],
      connections: bus.connectionNames.map((name) => byName.get(name)!),
    }))
    .sort((a, b) => b.connections.length - a.connections.length)

  const array = findPadArray(input)!
  const members = fieldMembers({ input, requests, array })!
  const frame = fieldFrames(input).next().value!
  const setup = prepareField({ input, requests, array, frame, members })
  const context = ballGrid(setup, setup.array)!
  const search = planBranchLeads(branchGroups(context)!, context)
  let result = search.next()
  while (!result.done) result = search.next()
  expect(result.value).toHaveLength(91)
  expect(checkLeads(result.value!, context)).toBe(true)
})
