import { expect, test } from "bun:test"
import {
  getDdrLengthOnlyPairsCircuit,
  loadDdrLengthOnlyPairs,
} from "./fixtures/ddr-length-only-pairs"

test("exports all captured via positions, diameters and physical layers", (): void => {
  const fixture = loadDdrLengthOnlyPairs()
  const original = structuredClone(fixture)
  const expected = fixture.input.traces.flatMap((trace) =>
    trace.route.flatMap((point) => {
      if (point.route_type !== "via") return []
      return [
        {
          x: point.x,
          y: point.y,
          outer_diameter: point.via_diameter,
          hole_diameter: point.via_hole_diameter,
          layers: point.layers,
        },
      ]
    }),
  )
  const circuit = getDdrLengthOnlyPairsCircuit({
    fixture,
    traces: fixture.traces,
    caption: "Captured DDR via geometry",
  })
  const vias = circuit.filter((element) => element.type === "pcb_via")
  expect(vias).toHaveLength(97)
  expect(
    vias.map((via) => ({
      x: via.x,
      y: via.y,
      outer_diameter: via.outer_diameter,
      hole_diameter: via.hole_diameter,
      layers: via.layers,
    })),
  ).toEqual(expect.arrayContaining(expected))
  expect(fixture).toEqual(original)
})
