import { expect, test } from "bun:test"
import { gunzipSync } from "node:zlib"
import { columnExits, columnGroups } from "../lib/dense-field/field"
import { foldRows } from "../lib/dense-field/fold"
import { ballGrid } from "../lib/dense-field/input"
import { findPadArray } from "../lib/dense-field/pad-array"
import type { SimpleRouteJson } from "../lib/types"
import buses from "../repros/srj13/07-buses.json"

function finish<T>(search: Generator<void, T>): T {
  let step = search.next()
  while (!step.done) step = search.next()
  return step.value
}

test("SRJ13-07 keeps both return taps in one drill column without the first side tap", async (): Promise<void> => {
  const file = Bun.file(
    new URL("./fixtures/srj13-07/example-07.json.gz", import.meta.url),
  )
  const board: SimpleRouteJson = JSON.parse(
    gunzipSync(await file.bytes()).toString(),
  )
  const byName = new Map(board.connections.map((c) => [c.name, c]))
  const selected = buses.filter((bus) => bus.busId !== "U_AUX14_U2")
  const requests = selected
    .map((bus) => ({
      ...board,
      buses: [bus],
      connections: bus.connectionNames.map((name) => byName.get(name)!),
    }))
    .sort((a, b) => b.connections.length - a.connections.length)
  const input = {
    ...board,
    buses: selected,
    connections: requests.flatMap((r) => r.connections),
  }
  const field = ballGrid({ input, requests }, findPadArray(input)!)!
  const leads = finish(columnExits(columnGroups(field)!, field))!
  const rows = finish(foldRows(leads, field))!

  const returns = rows.filter(({ i }) => {
    const id = field.banks[i].input.buses![0].busId
    return id === "U_AUX15_U2" || id === "U_AUX16_U2"
  })
  expect(returns).toHaveLength(6)
  expect(new Set(returns.map((pin) => pin.site[0])).size).toBe(1)
})
