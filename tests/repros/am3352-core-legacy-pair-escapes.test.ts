import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../../lib"
import { length } from "../../lib/geometry"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

// Exact request from Core's original-pad AM3352 fixture at 3a98952.
// No saved routes, geometry changes or relaxed quality limits.
test("escape reuse preserves legacy AM3352 bus quality", async (): Promise<void> => {
  const input = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/am3352-core-legacy-pair-escapes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as SimpleRouteJson
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  solver.solve()
  expectCompletedRouting(solver, original)
  expect(solver.traces).toHaveLength(47)
  const totalLength = solver.traces.reduce(
    (sum, trace) => sum + length(trace.route),
    0,
  )
  expect(totalLength).toBeLessThanOrEqual(1550)
  const graphics = solver.visualize()
  graphics.title = `AM3352: 47/47 connections; DRC passed; ${totalLength.toFixed(2)} mm of 1550 mm`
  await expect(getSvgFromGraphicsObject(graphics)).toMatchSvgSnapshot(
    import.meta.path,
  )
}, 900_000)
