import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { Obstacle, Point, SimpleRouteJson, Trace } from "../lib/types"
import {
  type Copper,
  clearanceToCopper,
  fixedCopper,
} from "../lib/vector-scene"

// The i.MX6 bus request as Core sends it (no via-in-pad) and the lanes main
// routes for it. A termination resistor on the back, under the BGA, joins the
// lane of ball T1 in a later request. Board coordinates in mm, +X right, +Y up.
function readFixture(name: string): unknown {
  return JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(`./fixtures/imx6-termination-escape/${name}`, import.meta.url),
      ),
    ).toString("utf8"),
  )
}
const input = readFixture("input.srj.json.gz") as SimpleRouteJson
const mainLanes = readFixture("main-lanes.json.gz") as Trace[]

/** Copper of every net but the pad's. */
function getOtherNetCopper(params: { copper: Copper[]; pad: Obstacle }) {
  const { copper, pad } = params
  return copper.filter(
    (part) => !part.owners.some((owner) => pad.connectedTo.includes(owner)),
  )
}

/** Through vias whose land touches an edge of the pad, every 0.05 mm along it. */
function getSitesBesidePad(params: { pad: Obstacle; viaRadiusMm: number }) {
  const { pad, viaRadiusMm } = params
  const sites: Point[] = []
  const halfWidthMm = pad.width / 2 + viaRadiusMm
  const halfHeightMm = pad.height / 2 + viaRadiusMm
  for (let offsetMm = -0.5; offsetMm <= 0.5; offsetMm += 0.05)
    sites.push(
      { x: pad.center.x + halfWidthMm, y: pad.center.y + offsetMm },
      { x: pad.center.x - halfWidthMm, y: pad.center.y + offsetMm },
      { x: pad.center.x + offsetMm, y: pad.center.y + halfHeightMm },
      { x: pad.center.x + offsetMm, y: pad.center.y - halfHeightMm },
    )
  return sites
}

function isSiteClear(params: {
  site: Point
  copper: Copper[]
  minDistanceMm: number
}) {
  const { site, copper, minDistanceMm } = params
  return copper.every(
    (part) => clearanceToCopper(site, site, part) >= minDistanceMm,
  )
}

test("i.MX6 lanes leave the back-side termination pad no via site", (): void => {
  const pad = input.obstacles.find(
    (obstacle) => obstacle.connectedTo[0] === "pcb_smtpad_389",
  )!
  const minDistanceMm =
    input.minViaPadDiameter! / 2 + input.minTraceToPadEdgeClearance!
  const pads = getOtherNetCopper({
    copper: fixedCopper({ ...input, traces: [] }),
    pad,
  })
  const lanes = getOtherNetCopper({
    copper: fixedCopper({ ...input, obstacles: [], traces: mainLanes }),
    pad,
  })
  const openBeforeRouting = getSitesBesidePad({
    pad,
    viaRadiusMm: input.minViaPadDiameter! / 2,
  }).filter((site) => isSiteClear({ site, copper: pads, minDistanceMm }))

  // Other nets' pads leave the pad via sites, and main's lanes take them all.
  expect(openBeforeRouting.length).toBeGreaterThan(0)
  expect(
    openBeforeRouting.filter((site) =>
      isSiteClear({ site, copper: lanes, minDistanceMm }),
    ),
  ).toEqual([])
  expect(pad.layers).toEqual(["bottom"])
})
