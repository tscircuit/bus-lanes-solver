import "bun-match-svg"
import { expect, test } from "bun:test"
import { BusLanesSolver } from "../lib"
import { busLengthReports, pairLengthReports } from "../lib/route-lengths"
import {
  getDdrLengthOnlyPairsSvg,
  loadDdrLengthOnlyPairs,
} from "./fixtures/ddr-length-only-pairs"

test("matches the native DDR lanes beside length-only pairs", async (): Promise<void> => {
  const fixture = loadDdrLengthOnlyPairs()
  const { input, traces } = fixture
  const original = structuredClone(fixture)
  const validation = BusLanesSolver.forValidation(input, traces, {
    smoothTuning: true,
  })
  validation.solve()
  expect(validation.error).toBe("Error: Final bus length skew violation")
  const solver = BusLanesSolver.forRefinement(input, traces, {
    smoothTuning: true,
  })
  solver.solve()
  expect(solver.solved).toBe(true)
  expect(solver.error).toBeNull()
  for (const report of busLengthReports(input, solver.traces)) {
    expect(report.aboveMinimumLength).toBe(true)
    expect(report.withinLengthLimit).toBe(true)
    if (report.toleranceMm !== null) expect(report.matched).toBe(true)
  }
  for (const report of pairLengthReports(input, solver.traces))
    expect(report.matched).toBe(true)
  expect(solver.getOutput().traces.slice(0, input.traces.length)).toEqual(
    input.traces,
  )
  expect(fixture).toEqual(original)
  await expect(
    getDdrLengthOnlyPairsSvg({
      fixture,
      traces: solver.traces,
      caption: "50 DDR paths connected; all length limits passed",
    }),
  ).toMatchSvgSnapshot(import.meta.path, "pcb")
}, 240000)
