import "./pcb-snapshot"
import { expect } from "bun:test"
import { type AnyCircuitElement, pcb_trace, pcb_via } from "circuit-json"
import type { Trace } from "../../lib"

/** Gap between status lines above the H616 pad field, in mm. */
const NOTE_LINE_PITCH_MM = 0.7

/** Board-space window around the controller and RAM pads, in mm. */
interface SnapshotViewport {
  minX: number
  maxX: number
  minY: number
  maxY: number
}

const H616_PAD_FIELD_VIEWPORT: SnapshotViewport = {
  minX: -13,
  maxX: 6,
  minY: 8,
  maxY: 21,
}

/**
 * The H616 eight-layer pad field with the given copper and status lines
 * (first line on top), by default around the controller and RAM pads.
 */
export async function expectEightLayerDdrSnapshot(params: {
  circuit: AnyCircuitElement[]
  traces: Trace[]
  notes: string[]
  testPath: string
  /** A board with the RAM moved needs a wider window. */
  viewport?: SnapshotViewport
}): Promise<void> {
  const {
    circuit,
    traces,
    notes,
    testPath,
    viewport = H616_PAD_FIELD_VIEWPORT,
  } = params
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
  for (const [index, text] of notes.entries())
    circuit.push({
      type: "pcb_note_text",
      pcb_note_text_id: `routing_status_${index}`,
      pcb_group_id: "routing_status",
      text,
      anchor_position: {
        x: (viewport.minX + viewport.maxX) / 2,
        y: viewport.maxY - 0.8 - index * NOTE_LINE_PITCH_MM,
      },
      font: "tscircuit2024",
      layer: "top",
      font_size: 0.45,
      anchor_alignment: "center",
    })
  await expect(circuit).toMatchPcbSnapshot({
    testPath,
    svgOptions: {
      backgroundColor: "white",
      width: 1400,
      height: 1000,
      viewport,
      shouldDrawErrors: false,
      shouldDrawRatsNest: false,
      showErrorsInTextOverlay: false,
    },
  })
}
