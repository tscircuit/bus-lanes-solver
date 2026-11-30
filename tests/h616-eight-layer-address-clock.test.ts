import "./fixtures/pcb-snapshot"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { type AnyCircuitElement, pcb_trace, pcb_via } from "circuit-json"
import {
  BusLanesPipelineSolver,
  type Connection,
  type SimpleRouteJson,
} from "../lib"
import { expectCompletedRouting } from "./fixtures/expect-completed-routing"

test.failing("matches H616 address, control and clock on eight layers", async (): Promise<void> => {
  const { input, fixedConnections, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-address-clock.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as {
    input: SimpleRouteJson
    fixedConnections: Connection[]
    circuit: AnyCircuitElement[]
  }
  const original = structuredClone(input)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(input).toEqual(original)
  expect(input.connections).toHaveLength(31)
  expect(input.traces).toHaveLength(22)
  expect(fixedConnections).toHaveLength(22)

  // The failed baseline shows the native pads and the data bytes routed
  // before this phase, and no candidate copper.
  const traces = [...input.traces!, ...(solver.solved ? solver.traces : [])]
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
  circuit.push({
    type: "pcb_note_text",
    pcb_note_text_id: "routing_status",
    pcb_group_id: "routing_status",
    text: solver.solved
      ? "31/31 address, control and clock lanes routed within 0.8 mm of the clock; DRC passed"
      : "FAILED: 0/31 address, control and clock lanes accepted; length matching found no room",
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
  expectCompletedRouting(solver, original, fixedConnections)
}, 3_600_000)
