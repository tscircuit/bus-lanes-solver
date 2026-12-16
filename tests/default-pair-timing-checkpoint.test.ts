import { expect, test } from "bun:test"
import { routeFreshSurfaceSeeds } from "../lib/route-fresh-surface-buses"
import { pairLengthReports } from "../lib/route-lengths"
import type { SimpleRouteJson } from "../lib/types"

test("a pair with the default matching contract is present in the timing checkpoint", (): void => {
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    bounds: { minX: -2, maxX: 12, minY: -3, maxY: 3 },
    obstacles: [],
    connections: ["P", "N"].map((name, index) => ({
      name,
      pointsToConnect: [0, 10].map((x) => ({
        x,
        y: index * 0.22,
        layer: "top",
      })),
    })),
    differentialPairs: [{ connectionNames: ["P", "N"], lengthTolerance: 0.1 }],
  }
  const before = structuredClone(input)
  const seeds = routeFreshSurfaceSeeds(
    input,
    input,
    [],
    new Map(input.connections.map((c) => [c.name, ["top"]])),
    { smoothTuning: true, denseSearch: true },
  )
  try {
    let candidate = seeds.next()
    for (
      let steps = 0;
      steps < 2000 && !candidate.done && !candidate.value;
      steps++
    )
      candidate = seeds.next()
    expect(candidate.done).toBe(false)
    if (!candidate.value || candidate.done)
      throw Error("Missing timing checkpoint")
    expect(candidate.value.phase).toBe("timing")
    const traces = [
      ...candidate.value.state.retained,
      ...candidate.value.state.traces,
    ]
    expect(traces).toHaveLength(2)
    expect(
      pairLengthReports(input, traces).map((report) => report.matched),
    ).toEqual([true])
    expect(input).toEqual(before)
  } finally {
    seeds.return(null)
  }
})
