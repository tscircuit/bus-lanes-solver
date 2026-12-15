import "bun-match-svg"
import { expect, test } from "bun:test"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../lib"
import { nativeValidationSrj } from "./fixtures/expect-completed-routing"
import { routeSnapshotSvg } from "./fixtures/whole-route-ddr3-vias"

// Both boards use two layers, so one XY position represents one physical drill.
function viaSites(traces: readonly Trace[]) {
  const sites = new Set<string>()
  for (const trace of traces) {
    for (const point of trace.route) {
      if (point.route_type === "via") sites.add(`${point.x},${point.y}`)
    }
  }
  return sites
}

const examples = [
  {
    name: "Allwinner H3 K51",
    fixture: "allwinner-h3-k51",
    connections: 51,
    inputVias: 258,
  },
  {
    name: "Zynq 7020 Full",
    fixture: "zynq-7020-full",
    connections: 45,
    inputVias: 212,
  },
]

for (const { name, fixture, connections, inputVias } of examples) {
  test(`snapshots the complete ${name} DDR3 route`, async (): Promise<void> => {
    const file = Bun.file(
      `${import.meta.dir}/fixtures/whole-route-ddr3-vias/${fixture}.srj.json.gz`,
    )
    const board: SimpleRouteJson & { traces: Trace[] } = JSON.parse(
      gunzipSync(await file.bytes()).toString(),
    )
    expect(board.layerCount).toBe(2)
    expect(board.connections).toHaveLength(connections)
    expect(board.differentialPairs).toHaveLength(2)
    const before = viaSites(board.traces)
    expect(before.size).toBe(inputVias)

    // Check the complete trace set against the original endpoints.
    const inputSrj = nativeValidationSrj({ ...board, traces: [] })
    const clearance = board.minTraceToPadEdgeClearance
    if (clearance !== 0.1) throw Error("Expected a 0.1 mm clearance rule")
    const validate = (traces: readonly Trace[]) => {
      const routedSrj = nativeValidationSrj({ ...board, traces: [...traces] })
      const native = { inputSrj, routedSrj }
      const result = validateOriginalEndpointConnectivity(native)
      return (
        result.valid &&
        result.connectedConnectionCount === connections &&
        validateRoutedCopperDrc({ ...native, clearance }).valid
      )
    }
    expect(validate(board.traces)).toBe(true)
    await expect(
      routeSnapshotSvg(name, board, board.traces, before.size),
    ).toMatchSvgSnapshot(import.meta.path, fixture)
  })
}
