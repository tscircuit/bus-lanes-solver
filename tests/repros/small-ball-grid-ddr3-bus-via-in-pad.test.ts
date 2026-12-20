import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesPipelineSolver } from "../../lib/bus-lanes-pipeline-solver"
import { BusLanesSolver } from "../../lib/bus-lanes-solver"
import { pairCouplingReports } from "../../lib/pair-coupling"
import type { SimpleRouteJson } from "../../lib/types"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

/** Height of the status line above the board, in mm. */
const LABEL_FONT_SIZE_MM = 0.9

/** Gap between the board's top edge and the status line, in mm. */
const LABEL_GAP_MM = 1

// The same DDR3 bus request for a board that allows via in pad. The
// controller's balls are 0.23 mm wide and the via land is 0.28 mm, so no via
// fits on a ball and its vias still go between the balls.
test("a DDR3 bus from balls smaller than the via land routes when the board allows via in pad", async (): Promise<void> => {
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
  const preparedInput = structuredClone(solver.input)
  solver.solve()
  expect(input.allowViaInPad).toBe(true)
  expect(input.connections).toHaveLength(49)
  expectCompletedRouting(solver, preparedInput)
  expect(
    pairCouplingReports(input, solver.traces).every((report) => report.matched),
  ).toBe(true)
  // As without via in pad, one bottom-side pad under the controller loses
  // its way out, and the solve reports it.
  expect(solver.stats.walledWaitingPcbPortIds).toEqual(["pcb_port_404"])
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.texts = [
    {
      x: input.bounds.minX,
      y: input.bounds.maxY + LABEL_GAP_MM,
      text: "49/49 signals routed; DRC and the requested skew and coupling passed",
      color: "#166534",
      fontSize: LABEL_FONT_SIZE_MM,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 1_500_000)
