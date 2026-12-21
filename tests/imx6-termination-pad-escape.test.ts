import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSealedTerminationPads } from "../lib/termination-pads"
import type { Obstacle, SimpleRouteJson, Trace } from "../lib/types"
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

/** Whether any of `parts` comes within `clearanceMm` of a keepout. */
function touchesKeepouts(params: {
  parts: Copper[]
  keepouts: Copper[]
  clearanceMm: number
}) {
  const { parts, keepouts, clearanceMm } = params
  return parts.some((part) =>
    keepouts.some(
      (keepout) =>
        keepout.layer === part.layer &&
        clearanceToCopper(part.a, part.b, keepout) - part.radius < clearanceMm,
    ),
  )
}

test("termination pad check keeps the path from the pad main's lanes seal to its lane via", (): void => {
  const pad = input.obstacles.find(
    (obstacle) => obstacle.connectedTo[0] === "pcb_smtpad_389",
  )!
  const clearanceMm = input.minTraceToPadEdgeClearance!

  const sealed = getSealedTerminationPads({ input, traces: mainLanes })

  // Only this pad is sealed. Its kept path runs on its layer, clear of other
  // nets' pads, and main's lanes take it.
  expect(sealed.map((termination) => termination.pcb_port_id)).toEqual([
    "pcb_port_389",
  ])
  const keepoutObstacles = sealed[0]!.laneViaPathKeepouts
  expect(keepoutObstacles.every((k) => k.layers.join() === "bottom")).toBe(true)
  const keepouts = fixedCopper({ ...input, obstacles: keepoutObstacles })
  const pads = getOtherNetCopper({
    copper: fixedCopper({ ...input, traces: [] }),
    pad,
  })
  const lanes = getOtherNetCopper({
    copper: fixedCopper({ ...input, obstacles: [], traces: mainLanes }),
    pad,
  })
  expect(touchesKeepouts({ parts: pads, keepouts, clearanceMm })).toBe(false)
  expect(touchesKeepouts({ parts: lanes, keepouts, clearanceMm })).toBe(true)
  // Without lanes nothing seals it.
  expect(getSealedTerminationPads({ input, traces: [] })).toEqual([])
})
