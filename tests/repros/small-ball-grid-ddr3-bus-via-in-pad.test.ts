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

// The same DDR3 bus request for a board that allows via in pad. The
// controller's balls are 0.23 mm wide and the via land is 0.28 mm, so no via
// fits on a ball and its vias still go between the balls.
test("repro: a DDR3 bus from balls smaller than the via land finds no complete route when the board allows via in pad", async (): Promise<void> => {
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/small-ball-grid-ddr3-bus/input.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const solver = new BusLanesPipelineSolver(input, {
    reserveEscapeSites: "auto",
    hasLaterBusRequest: false,
  })
  solver.solve()
  expect(input.allowViaInPad).toBe(true)
  expect(input.connections).toHaveLength(49)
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
}, 2_400_000)
