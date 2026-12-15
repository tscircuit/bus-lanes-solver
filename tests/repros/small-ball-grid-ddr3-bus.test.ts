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

// The DDR3 bus request Core sends for a board whose controller is a 0.5 mm
// pitch ball grid, here for a board that does not allow via in pad: two byte
// lanes, the clock pair, and the address and control lanes matched to it.
test("a DDR3 bus from a 0.5 mm ball grid routes within its skew and coupling limits", async (): Promise<void> => {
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
  const preparedInput = structuredClone(solver.input)
  solver.solve()
  expect(input.connections).toHaveLength(49)
  expect(input.differentialPairs).toHaveLength(3)
  expectCompletedRouting(solver, preparedInput)
  expect(
    pairCouplingReports(input, solver.traces).every((report) => report.matched),
  ).toBe(true)
  // One waiting pad, of a bottom-side part under the controller, loses its
  // way out: the lanes over it found no other room. The solve reports it.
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
