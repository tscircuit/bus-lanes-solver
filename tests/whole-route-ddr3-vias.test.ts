import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { optimizeRouteVias, type SimpleRouteJson, type Trace } from "../lib"
import { length } from "../lib/geometry"
import { routeAnglesAreConventional } from "../lib/route-angle-validation"
import { nativeValidationSrj } from "./fixtures/expect-completed-routing"
import { routeSnapshotSvg } from "./fixtures/via-optimization/route-snapshot-svg"
import { viaSites } from "./fixtures/via-optimization/via-sites"

// Saved routes from autorouter #4200. The fixture includes both source notices.
const file = new URL(
  "./fixtures/whole-route-ddr3-vias.json.gz",
  import.meta.url,
)
const {
  boards,
}: { boards: Record<string, SimpleRouteJson & { traces: Trace[] }> } =
  JSON.parse(gunzipSync(readFileSync(file)).toString())

const examples = [
  {
    name: "Allwinner H3 K51",
    fixture: "allwinner-h3-k51",
    connections: 51,
    inputVias: 258,
    maxVias: 212,
  },
  {
    name: "Zynq 7020 Full",
    fixture: "zynq-7020-full",
    connections: 45,
    inputVias: 212,
    maxVias: 168,
  },
]

for (const { name, fixture, connections, inputVias, maxVias } of examples) {
  test(`reduces vias on the complete ${name} DDR3 route`, async (): Promise<void> => {
    const board = boards[fixture]
    const original = structuredClone(board)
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
    const optimized = optimizeRouteVias(board, {
      // Spend a larger, deterministic budget on the offline snapshots.
      maxIterations: 5_000,
      gridStep: board.minTraceWidth / 2,
      maxCandidates: 512,
      searchPadding: 2.5,
      validate,
    })
    expect(board).toEqual(original)
    expect(validate(optimized)).toBe(true)
    expect(optimized).toHaveLength(board.traces.length)

    // These inputs already exceed the pair length limits. The via pass
    // must preserve each pair exactly, including its original skew.
    const pairs = new Set(
      board.differentialPairs?.flatMap((pair) => pair.connectionNames),
    )
    const anchors = (trace: Trace) => [
      trace.connection_name,
      trace.route[0],
      trace.route.at(-1),
    ]
    const protectedTraces = board.traces
      .map((trace, index) => ({ trace, index }))
      .filter(
        ({ trace }) => trace.isFixed || pairs.has(trace.connection_name ?? ""),
      )
    expect(optimized.map(anchors)).toEqual(board.traces.map(anchors))
    expect(protectedTraces.map(({ index }) => optimized[index])).toEqual(
      protectedTraces.map(({ trace }) => trace),
    )
    expect(
      optimized.every(
        (trace, index) =>
          !routeAnglesAreConventional([board.traces[index]]) ||
          routeAnglesAreConventional([trace]),
      ),
    ).toBe(true)
    const after = viaSites(optimized)
    expect([...after].every((site) => before.has(site))).toBe(true)
    expect(after.size).toBeLessThan(before.size)
    expect(after.size).toBeLessThanOrEqual(maxVias)
    const planarLength = (traces: Trace[]) =>
      traces.reduce((sum, trace) => sum + length(trace.route), 0)
    expect(planarLength(optimized)).toBeLessThanOrEqual(
      planarLength(board.traces),
    )
    await expect(
      routeSnapshotSvg({
        name,
        board,
        traces: optimized,
        viaCount: after.size,
      }),
    ).toMatchSvgSnapshot(import.meta.path, fixture)
  }, 30_000)
}
