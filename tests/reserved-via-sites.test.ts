import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { SimpleRouteJson } from "../lib"
import { distance } from "../lib/geometry"
import { getPendingPads, reservedViaSites } from "../lib/pending-via-sites"

test("Core's keepouts are via sites of the pending pads of their net that reach them", () => {
  const { input } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson }
  // Core adds a round keepout of no component for each reserved escape via.
  const keepouts = input.obstacles.filter((obstacle) => !obstacle.componentId)
  const withoutKeepouts: SimpleRouteJson = {
    ...input,
    obstacles: input.obstacles.filter((obstacle) => obstacle.componentId),
  }
  const pending = getPendingPads(input)
  const sites = pending.map((pad) =>
    reservedViaSites(input, input.obstacles, pad),
  )

  expect(pending).toHaveLength(569)
  expect(keepouts).toHaveLength(46)
  // Each reservation serves at least one pending pad of its net.
  for (const keepout of keepouts)
    expect(
      sites.some((padSites) =>
        padSites.some((site) => distance(site[0].b, keepout.center) < 1e-9),
      ),
    ).toBe(true)
  // A keepout names a net, not a pad: 78 pending pads have one of their net
  // within the longest reserved escape, and 70 of them reach it in a straight
  // escape clear of every other net. The rest keep only their own sites.
  const nearKeepout = pending.filter(({ pad, owners }) =>
    keepouts.some(
      (keepout) =>
        keepout.connectedTo.some((id) => owners.includes(id)) &&
        distance(keepout.center, pad.center) <= 2.5,
    ),
  )
  expect(nearKeepout).toHaveLength(78)
  expect(sites.filter((padSites) => padSites.length)).toHaveLength(70)
  for (const pad of getPendingPads(withoutKeepouts))
    expect(
      reservedViaSites(withoutKeepouts, withoutKeepouts.obstacles, pad),
    ).toEqual([])
})

test("a ball whose nearest clear keepout lies past the solver's own sites still counts it", () => {
  const { input } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-address-clock.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson }
  // Ground ball pcb_port_518 sits on the edge of the H616 ball grid. Core
  // reserved no site of its own for it; the nearest ground keepout, 2.06 mm
  // away, is cut off by another net, and the next one is 2.34 mm away.
  const ball = getPendingPads(input).find(
    ({ port }) => port === "pcb_port_518",
  )!
  const sites = reservedViaSites(input, input.obstacles, ball)
  expect(sites).toHaveLength(1)
  const [escape] = sites[0]!
  expect(distance(escape.a, escape.b)).toBeCloseTo(2.344, 3)
  expect(escape.layer).toBe("top")
})
