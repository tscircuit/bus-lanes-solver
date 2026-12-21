import { expect, test } from "bun:test"
import { signalTrace } from "../lib/flexible-signal-state"
import { traceLength } from "../lib/trace-length"
import { trimPairedDetour } from "../lib/trim-paired-detour"
import type { SimpleRouteJson } from "../lib/types"

test("both arms of a paired bend shrink together within overlapping length limits", () => {
  const routes = [
    [
      [0, 0],
      [2, 0],
      [3, 1],
      [3, 3],
      [2, 4],
      [0, 4],
    ],
    [
      [0, 0.25],
      [2, 0.25],
      [3, 1.25],
      [3, 3.25],
      [2, 4.25],
      [0, 4.25],
    ],
    [
      [0, 6],
      [8, 6],
    ],
    [
      [0, 7],
      [8.6, 7],
    ],
  ].map((run) => run.map(([x, y]) => ({ x, y, layer: "top" })))
  const input: SimpleRouteJson = {
    bounds: { minX: -1, minY: -1, maxX: 10, maxY: 10 },
    layerCount: 2,
    minTraceWidth: 0.12,
    obstacles: [],
    connections: routes.map((r, i) => ({
      name: String(i),
      pointsToConnect: [r[0], r.at(-1)!],
    })),
    differentialPairs: [{ connectionNames: ["0", "1"], lengthTolerance: 0.2 }],
    buses: [
      { busId: "tight", connectionNames: ["0", "1", "2"], maxLengthSkew: 1 },
      {
        busId: "wide",
        connectionNames: ["0", "1", "2", "3"],
        maxLengthSkew: 2,
      },
    ],
  }
  const full = input.connections.map((c, i) =>
    signalTrace(input, c, routes[i], "top"),
  )
  const rails = full.slice(0, 2)
  for (const rail of rails) rail.coupledSection = [0, 5]
  const before = structuredClone(full)
  const [pair] = trimPairedDetour({ input, full, rails })
  const longest = traceLength(input, full[3])
  for (const [index, rail] of pair.entries()) {
    const original = rails[index]
    expect(traceLength(input, rail)).toBeCloseTo(
      2 * longest - traceLength(input, original),
      8,
    )
    expect(rail.route[0]).toEqual(original.route[0])
    expect(rail.route.at(-1)).toEqual(original.route.at(-1))
    expect(rail.route[2].x - rail.route[1].x).toBeCloseTo(1, 8)
  }
  expect(full).toEqual(before)
})
