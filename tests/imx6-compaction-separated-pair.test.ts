import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import {
  carrierCompactionView,
  signalEnvelope,
} from "../lib/carrier-compaction-view"
import { compactEnvelopeCandidate } from "../lib/compact-envelope"
import {
  exteriorPairSpacingRegressed,
  exteriorPairSpacingReports,
} from "../lib/exterior-pair-spacing"
import { joinedSignalGeometryIsValid } from "../lib/joined-signal-geometry"
import { createTerminalViaClearanceChecker } from "../lib/terminal-via-clearance"
import type { SimpleRouteJson, Trace } from "../lib/types"

const fixture: { input: SimpleRouteJson; acceptedTraces: Trace[] } = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL(
        "fixtures/imx6-compaction/accepted-route.json.gz",
        import.meta.url,
      ),
    ),
  ).toString(),
)

test("i.MX6 compaction keeps a valid tighter route that leaves every pair's coupling unchanged", () => {
  const { input, acceptedTraces } = fixture
  const view = carrierCompactionView(input, acceptedTraces)
  if (!view) throw Error("The accepted i.MX6 route has no compaction view")
  const search = compactEnvelopeCandidate(
    view.input,
    view.carriers,
    "conservative",
  )
  let step = search.next()
  while (!step.done) step = search.next()
  const candidate = step.value
  const complete = view.join(candidate)
  const before = signalEnvelope(acceptedTraces)
  const after = signalEnvelope(complete)

  // Every check compaction applies before the pair check passes.
  expect(after.areaMm2).toBeLessThan(before.areaMm2 - 1)
  expect(after.minX).toBeGreaterThanOrEqual(before.minX - 1e-8)
  expect(after.maxX).toBeLessThanOrEqual(before.maxX + 1e-8)
  expect(after.minY).toBeGreaterThanOrEqual(before.minY - 1e-8)
  expect(after.maxY).toBeLessThanOrEqual(before.maxY + 1e-8)
  expect(
    candidate.every((trace, i) =>
      createTerminalViaClearanceChecker(
        view.input,
        view.carriers[i],
      )(trace.route),
    ),
  ).toBe(true)
  expect(
    complete.every((trace) =>
      joinedSignalGeometryIsValid({ input, trace, smoothTuning: true }),
    ),
  ).toBe(true)
  const validator = BusLanesSolver.forValidation(view.input, candidate, {
    smoothTuning: true,
    denseSearch: true,
  })
  while (!validator.solved && !validator.failed) validator.step()
  expect(validator.solved).toBe(true)

  // The candidate couples every pair exactly as the accepted route does.
  const acceptedSpacing = exteriorPairSpacingReports(view.input, view.carriers)
  expect(exteriorPairSpacingReports(view.input, candidate)).toEqual(
    acceptedSpacing,
  )
  // Two pairs were accepted with a short separated stretch. Compaction judges
  // a candidate against the route it would replace, so it keeps this one.
  expect(
    acceptedSpacing
      .filter((report) => !report.matched)
      .map((report) => report.connectionNames),
  ).toEqual([
    ["source_trace_77", "source_trace_78"],
    ["source_trace_81", "source_trace_82"],
  ])
  expect(
    exteriorPairSpacingRegressed({
      incumbent: acceptedSpacing,
      candidate: exteriorPairSpacingReports(view.input, candidate),
    }),
  ).toBe(false)
})
