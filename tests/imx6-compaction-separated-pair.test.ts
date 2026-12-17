import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import {
  carrierCompactionView,
  signalEnvelope,
} from "../lib/carrier-compaction-view"
import { compactEnvelopeCandidate } from "../lib/compact-envelope"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { joinedSignalGeometryIsValid } from "../lib/joined-signal-geometry"
import { createTerminalViaClearanceChecker } from "../lib/terminal-via-clearance"
import type { SimpleRouteJson, Trace } from "../lib/types"

// This historical route predates the complete joined self-short check.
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
const compactionTestTimeoutMs = 60_000

test(
  "i.MX6 carrier compaction cannot hide an inherited joined pair shortcut",
  async () => {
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
    const invalidJoined = (traces: Trace[]) =>
      traces
        .filter(
          (trace) =>
            !joinedSignalGeometryIsValid({ input, trace, smoothTuning: true }),
        )
        .map((trace) => trace.connection_name)
    // Both carrier-only checks and unchanged coupling miss the same inherited
    // approach shortcut. Neither saved route may count as valid joined copper.
    expect(invalidJoined(acceptedTraces)).toEqual(["source_trace_78"])
    expect(invalidJoined(complete)).toEqual(["source_trace_78"])
    const validator = BusLanesSolver.forValidation(view.input, candidate, {
      smoothTuning: true,
      denseSearch: true,
    })
    while (!validator.solved && !validator.failed) validator.step()
    expect(validator.solved).toBe(true)

    // The candidate couples every pair exactly as the accepted route does.
    const acceptedSpacing = exteriorPairSpacingReports(
      view.input,
      view.carriers,
    )
    expect(exteriorPairSpacingReports(view.input, candidate)).toEqual(
      acceptedSpacing,
    )
    // Two pairs were accepted with a short separated stretch, and the
    // candidate keeps both exactly as they were.
    expect(
      acceptedSpacing
        .filter((report) => !report.matched)
        .map((report) => report.connectionNames),
    ).toEqual([
      ["source_trace_77", "source_trace_78"],
      ["source_trace_81", "source_trace_82"],
    ])
  },
  compactionTestTimeoutMs,
)
