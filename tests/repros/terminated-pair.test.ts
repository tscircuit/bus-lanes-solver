import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  pairLengthReports,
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

test.each(["source-to-load", "terminated"] as const)(
  "%s differential pair passes connectivity, DRC, skew and spacing",
  async (topology) => {
    const input = terminatedPair()
    for (const connection of input.connections) {
      expect(connection.pointsToConnect).toHaveLength(3)
      if (topology === "source-to-load") connection.pointsToConnect.pop()
      else connection.pointsToConnect.reverse()
    }
    const original = structuredClone(input)
    const solver = new BusLanesPipelineSolver(input)
    solver.solve()
    expectCompletedRouting(solver, original)
    const [pair] = pairLengthReports(input, solver.traces.toReversed())
    expect(pair.lengths.map((member) => member.totalLengthMm)).toEqual([8, 8])
    const graphics = new BusLanesSolver(solver.getOutput()).visualize()
    await expect(
      getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
    ).toMatchSvgSnapshot(import.meta.path, topology)
  },
)

test("a termination on just one leg leaves the two-terminal mate intact", () => {
  const input = terminatedPair()
  input.connections[1].pointsToConnect.pop()
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, original)
})

test("both branched legs must identify their source-to-load path", () => {
  const input = terminatedPair()
  input.buses![0].lengthMatchingPaths!.pop()
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.error).toContain(
    "requires explicit source-to-load path endpoints",
  )
  expect(solver.traces).toHaveLength(0)
})

test("uncoupled termination copper counts toward the pair budget", () => {
  const input = terminatedPair()
  input.differentialPairs![0].maxUncoupledLength = 0.1
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.error).toContain("does not meet its coupling constraints")
  expect(solver.traces).toHaveLength(0)
})
