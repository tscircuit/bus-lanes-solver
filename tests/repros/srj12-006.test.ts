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

// tscircuit/dataset-srj12-bus-routing@2f8456e. The SRJ has no bus declaration.
// Keep all 19 HDMI1 to J1 connections, their original pads and every obstacle.
test("SRJ12 sample006 routes the HDMI bus between facing rows", async (): Promise<void> => {
  const file = new URL("../fixtures/srj12/sample006.json.gz", import.meta.url)
  const input: SimpleRouteJson = JSON.parse(
    gunzipSync(readFileSync(file)).toString(),
  )
  input.buses = [
    {
      busId: "HDMI1_J1",
      connectionNames: input.connections.map((c) => c.name),
    },
  ]
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expectCompletedRouting(solver, input)
  for (const trace of solver.traces) {
    expect(trace.route.filter((p) => p.route_type === "via")).toHaveLength(0)
  }
  const graphics = new BusLanesSolver(solver.getOutput()).visualize()
  graphics.points = []
  graphics.title = "SRJ12 · sample006 · HDMI1 to J1"
  const svg = getSvgFromGraphicsObject(graphics, {
    backgroundColor: "white",
    includeTextLabels: false,
    svgWidth: 960,
    svgHeight: 1120,
  })
  await expect(svg).toMatchSvgSnapshot(import.meta.path)
})
