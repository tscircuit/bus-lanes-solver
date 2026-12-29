import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { expandedSignalSites } from "../lib/expanded-signal-sites"
import type { SimpleRouteJson } from "../lib/types"

test("A13 resistor escape candidates keep the drill outside their own rotated pad", () => {
  const input = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("../repros/a13-coupled-pairs/input.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as SimpleRouteJson
  const connection = input.connections.find(
    (connection) => connection.name === "source_trace_47",
  )!
  const search = expandedSignalSites({
    input,
    connection,
    targetLayer: "bottom",
  })
  let next = search.next()
  while (!next.done) next = search.next()
  const sites = next.value[0]
  expect(sites.length).toBeGreaterThan(0)
  // The old half-pitch site drills through RN9.1's own rotated copper.
  const forbidden = { x: 3.6267774024034067, y: -3.701923230623102 }
  expect(
    sites.some(
      (site) =>
        Math.hypot(site.point.x - forbidden.x, site.point.y - forbidden.y) <
        1e-8,
    ),
  ).toBe(false)
})
