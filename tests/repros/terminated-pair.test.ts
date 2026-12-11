import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type SimpleRouteJson,
} from "../../lib"
import { expectCompletedRouting } from "../fixtures/expect-completed-routing"

function terminatedPair(): SimpleRouteJson {
  // Captured at autorouting:start from board.tsx with tscircuit 0.0.3301.
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../../repros/terminated-pair/phase.srj.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  )
  const bus = input.buses![0]
  bus.lengthMatchingPaths = input.connections.map(
    ({ name, pointsToConnect }) => {
      // The TSX trace paths each run from source to load to resistor.
      const [source, load] = pointsToConnect
      return {
        connectionName: name,
        pcbPortIds: [source.pcb_port_id!, load.pcb_port_id!],
      }
    },
  )
  return input
}

test("the source-to-load differential pair routes without the termination branches", async () => {
  const input = terminatedPair()
  for (const connection of input.connections) connection.pointsToConnect.pop()
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, original)
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path, "source-to-load")
})

test("adding a termination pad to each leg rejects the declared pair", () => {
  const input = terminatedPair()
  expect(input.connections.map((c) => c.pointsToConnect.length)).toEqual([3, 3])
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.solved).toBe(false)
  expect(solver.error).toContain(
    "Multi-terminal differential pairs are not supported",
  )
  expect(solver.traces).toHaveLength(0)
})
