import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import type { SimpleRouteJson } from "../../lib/types"

/** Height of the status line above the board, in mm. */
const LABEL_FONT_SIZE_MM = 0.9

/** Gap between the board's top edge and the status line, in mm. */
const LABEL_GAP_MM = 1

// The DDR3 bus request Core sends for a board whose controller is a 0.5 mm
// pitch ball grid, here for a board that does not allow via in pad: two byte
// lanes, the clock pair, and the address and control lanes matched to it.
test("repro: a DDR3 bus from a 0.5 mm ball grid finds no complete route", async (): Promise<void> => {
  const request: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/small-ball-grid-ddr3-bus/input.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const input: SimpleRouteJson = { ...request, allowViaInPad: false }
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  solver.solve()
  expect(input.connections).toHaveLength(49)
  expect(input.differentialPairs).toHaveLength(3)
  expect(solver.solved).toBe(false)
  expect(solver.error).toBe("BusLanesPipelineSolver ran out of iterations")
  const graphics = new BusLanesSolver(input).visualize()
  graphics.texts = [
    {
      x: input.bounds.minX,
      y: input.bounds.maxY + LABEL_GAP_MM,
      text: "FAILED: 0/49 signals routed; the solver ran out of iterations",
      color: "#b91c1c",
      fontSize: LABEL_FONT_SIZE_MM,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 1_500_000)
