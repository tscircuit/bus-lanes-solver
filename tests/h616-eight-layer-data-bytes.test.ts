import "./fixtures/pcb-snapshot"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { type AnyCircuitElement, pcb_trace, pcb_via } from "circuit-json"
import {
  BusLanesPipelineSolver,
  type SimpleRouteJson,
  type Trace,
} from "../lib"
import { busLengthReports } from "../lib/route-lengths"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

/** The inner layers a lane runs on between its two escapes. */
function getCarrierLayers(lane: Trace): string {
  const layers = new Set<string>()
  for (const point of lane.route)
    if (point.route_type === "wire" && point.layer !== "top")
      layers.add(point.layer)
  return [...layers].join("+")
}

test.failing("matches both H616 data bytes on eight layers", async (): Promise<void> => {
  const { input, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson; circuit: AnyCircuitElement[] }
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(input).toEqual(original)
  expect(input.connections).toHaveLength(22)

  // The failed baseline shows the native pads and no candidate copper.
  const traces = solver.solved ? solver.traces : []
  circuit.push(...traces.map((trace) => pcb_trace.parse(trace)))
  for (const trace of traces)
    for (const [index, point] of trace.route.entries())
      if (point.route_type === "via")
        circuit.push(
          pcb_via.parse({
            type: "pcb_via",
            pcb_via_id: `${trace.pcb_trace_id}_via_${index}`,
            pcb_trace_id: trace.pcb_trace_id,
            x: point.x,
            y: point.y,
            outer_diameter: point.via_diameter,
            hole_diameter: point.via_hole_diameter,
            layers: point.layers ?? [point.from_layer, point.to_layer],
          }),
        )
  const strobePairLayers = (input.differentialPairs ?? []).map((pair) =>
    pair.connectionNames.map((connectionName) =>
      getCarrierLayers(
        traces.find((trace) => trace.connection_name === connectionName)!,
      ),
    ),
  )
  const byteReports = busLengthReports(input, traces)
  const bytesInsideBound = byteReports.map((report) =>
    report.skewMm! <= report.toleranceMm! ? "yes" : "no",
  )
  circuit.push({
    type: "pcb_note_text",
    pcb_note_text_id: "strobe_pair_status",
    pcb_group_id: "routing_status",
    text: `DQS pair layers: ${strobePairLayers.map((layers) => layers.join(" / ")).join(", ")}. Bytes strictly within 0.8 mm: ${bytesInsideBound.join(", ")}`,
    anchor_position: { x: -3.5, y: 19.5 },
    font: "tscircuit2024",
    layer: "top",
    font_size: 0.45,
    anchor_alignment: "center",
  })
  circuit.push({
    type: "pcb_note_text",
    pcb_note_text_id: "routing_status",
    pcb_group_id: "routing_status",
    text: solver.solved
      ? "22/22 data lanes routed; each byte within 0.8 mm; DRC passed"
      : "FAILED: 0/22 data lanes accepted; length matching found no room",
    anchor_position: { x: -3.5, y: 20.2 },
    font: "tscircuit2024",
    layer: "top",
    font_size: 0.45,
    anchor_alignment: "center",
  })
  await expect(circuit).toMatchPcbSnapshot({
    testPath: import.meta.path,
    svgOptions: {
      backgroundColor: "white",
      width: 1400,
      height: 1000,
      viewport: { minX: -13, maxX: 6, minY: 8, maxY: 21 },
      shouldDrawErrors: false,
      shouldDrawRatsNest: false,
      showErrorsInTextOverlay: false,
    },
  })
  expect(solver.error).toBeNull()
  expectCompletedRouting(solver, original)
  // Both legs of a strobe pair travel on the same inner layer, and a byte
  // stays inside its bound without relying on a comparison tolerance.
  for (const [positiveLayers, negativeLayers] of strobePairLayers)
    expect(positiveLayers).toBe(negativeLayers)
  expect(bytesInsideBound).toEqual(["yes", "yes"])
}, 900_000)
