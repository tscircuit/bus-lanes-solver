import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import type { SimpleRouteJson } from "../../lib/types"

test("H616 user bus request rejects a forward S-bend", () => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/h616-user-buses/input.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.failed).toBe(true)
  expect(solver.error).toContain("Final self-clearance violation")
}, 120_000)
