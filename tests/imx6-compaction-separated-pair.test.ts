import { expect, test } from "bun:test"
import "bun-match-svg"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  getSvgFromGraphicsObject,
  type GraphicsObject,
  type Line,
} from "graphics-debug"
import { BusLanesSolver } from "../lib/bus-lanes-solver"
import {
  carrierCompactionView,
  signalEnvelope,
} from "../lib/carrier-compaction-view"
import { compactEnvelopeCandidate } from "../lib/compact-envelope"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { getObstacleGraphics } from "../lib/get-obstacle-graphics"
import { joinedSignalGeometryIsValid } from "../lib/joined-signal-geometry"
import { layerColor } from "../lib/layer-colors"
import { createTerminalViaClearanceChecker } from "../lib/terminal-via-clearance"
import { pointSegmentDistance } from "../lib/geometry"
import type { Point, SimpleRouteJson, Trace } from "../lib/types"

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

// Builds one compaction candidate and validates it, about 5 s on CI.
const compactionTestTimeoutMs = 60_000

test(
  "i.MX6 compaction proposes a valid tighter route that leaves every pair's coupling unchanged",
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
    const acceptedSpacing = exteriorPairSpacingReports(
      view.input,
      view.carriers,
    )
    expect(exteriorPairSpacingReports(view.input, candidate)).toEqual(
      acceptedSpacing,
    )
    // Two pairs were accepted with a short separated stretch. Compaction
    // requires every pair to be fully coupled, so it rejects this candidate
    // and every other one, and the i.MX6 route keeps its accepted envelope.
    expect(
      acceptedSpacing
        .filter((report) => !report.matched)
        .map((report) => report.connectionNames),
    ).toEqual([
      ["source_trace_77", "source_trace_78"],
      ["source_trace_81", "source_trace_82"],
    ])

    // The envelope step keeps a candidate only when every pair is fully
    // coupled outside the package regions (optimizeEnvelope in
    // lib/bus-lanes-pipeline-solver.ts), so the accepted route stays.
    const kept = exteriorPairSpacingReports(view.input, candidate).every(
      (report) => report.matched,
    )
      ? candidate
      : view.carriers
    expect(kept).toBe(view.carriers)
    await expect(
      getSvgFromGraphicsObject(
        routeGraphics({
          input,
          traces: view.join(kept),
          envelope: before,
          title: "Compaction keeps the accepted route",
        }),
        { backgroundColor: "white" },
      ),
    ).toMatchSvgSnapshot(import.meta.path)
  },
  compactionTestTimeoutMs,
)

/** The kept route on the copper around it, with the envelope compaction
 * starts from as a dashed box and the kept route's area in the title. */
function routeGraphics(params: {
  input: SimpleRouteJson
  traces: Trace[]
  envelope: ReturnType<typeof signalEnvelope>
  title: string
}): GraphicsObject {
  const { input, traces, envelope, title } = params
  const kept = signalEnvelope(traces)
  const marginMm = 1
  const nearby = input.obstacles.filter(
    (obstacle) =>
      obstacle.center.x > envelope.minX - marginMm &&
      obstacle.center.x < envelope.maxX + marginMm &&
      obstacle.center.y > envelope.minY - marginMm &&
      obstacle.center.y < envelope.maxY + marginMm,
  )
  const { rects, circles } = getObstacleGraphics(nearby)
  const lines: Line[] = traces.flatMap((trace) =>
    wireRuns(trace).map((run) => ({
      points: simplifiedPoints({ points: run.points, toleranceMm: 0.01 }),
      strokeWidth: run.widthMm,
      strokeColor: layerColor(run.layer),
      layer: run.layer,
    })),
  )
  lines.push({
    points: [
      { x: envelope.minX, y: envelope.minY },
      { x: envelope.maxX, y: envelope.minY },
      { x: envelope.maxX, y: envelope.maxY },
      { x: envelope.minX, y: envelope.maxY },
      { x: envelope.minX, y: envelope.minY },
    ],
    strokeWidth: 0.15,
    strokeColor: "#dc2626",
    strokeDash: "0.6 0.3",
    layer: "envelope",
  })
  return {
    rects,
    circles,
    lines,
    texts: [
      {
        x: envelope.minX,
        y: envelope.maxY + 1,
        text: `${title}: ${kept.areaMm2.toFixed(1)} mm² envelope, ${envelope.areaMm2.toFixed(1)} mm² before (dashed box)`,
        color: "#111827",
        fontSize: 0.6,
        anchorSide: "bottom_left",
      },
    ],
  }
}

/** Consecutive wire points on one layer, drawn as one polyline. */
function wireRuns(trace: Trace) {
  const runs: Array<{ layer: string; widthMm: number; points: Point[] }> = []
  for (const point of trace.route) {
    if (point.route_type !== "wire") continue
    const run = runs.at(-1)
    if (run?.layer === point.layer) run.points.push({ x: point.x, y: point.y })
    else
      runs.push({
        layer: point.layer,
        widthMm: point.width,
        points: [{ x: point.x, y: point.y }],
      })
  }
  return runs.filter((run) => run.points.length > 1)
}

/** Ramer-Douglas-Peucker, so the snapshot keeps the drawing but not every
 * point of each smoothed meander. */
function simplifiedPoints(params: {
  points: Point[]
  toleranceMm: number
}): Point[] {
  const { points, toleranceMm } = params
  if (points.length < 3) return points
  const first = points[0]
  const last = points[points.length - 1]
  let farthestIndex = 0
  let farthestMm = 0
  for (let i = 1; i < points.length - 1; i++) {
    const offsetMm = pointSegmentDistance(points[i], [first, last])
    if (offsetMm > farthestMm) {
      farthestMm = offsetMm
      farthestIndex = i
    }
  }
  if (farthestMm <= toleranceMm) return [first, last]
  return [
    ...simplifiedPoints({
      points: points.slice(0, farthestIndex + 1),
      toleranceMm,
    }).slice(0, -1),
    ...simplifiedPoints({ points: points.slice(farthestIndex), toleranceMm }),
  ]
}
