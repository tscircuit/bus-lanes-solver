import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { initialSignalDogbones } from "../lib/initial-signal-dogbones"
import { matchNativeCarrierSignals } from "../lib/match-native-carrier-signals"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("native matching preserves legal reserved fanouts between coarse grid nodes", async () => {
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    bounds: { minX: -4.03, maxX: 4, minY: -3.03, maxY: 3 },
    connections: [
      {
        name: "SIGNAL",
        pointsToConnect: [
          { x: -2, y: 0, layer: "top" },
          { x: 2, y: 0, layer: "top" },
        ],
      },
    ],
    obstacles: [-2, 2].flatMap((x, i) =>
      [0, 0.8].flatMap((dy) =>
        [0, 0.8].map((dx) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `U${i}`,
          center: { x: x + dx, y: dy },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: !dx && !dy ? ["SIGNAL"] : [],
        })),
      ),
    ),
  }
  const native = initialSignalDogbones(
    input,
    {
      targetLayers: new Map([["SIGNAL", "inner1"]]),
      viaDiameter: 0.3,
      viaHoleDiameter: 0.1,
      traceWidth: 0.1,
      clearance: 0.1,
    },
    0,
  )
  const vias = native.traces.flatMap((t) =>
    t.route.filter((p) => p.route_type === "via"),
  )
  expect(vias).toHaveLength(2)
  const xs = vias.map((p) => p.x).sort((a, b) => a - b),
    y = vias[0].y,
    r = 0.252,
    b = input.bounds
  // Other-layer copper leaves only the two already assigned native via sites.
  for (const [x0, x1, y0, y1] of [
    [b.minX, b.maxX, b.minY, y - r],
    [b.minX, b.maxX, y + r, b.maxY],
    [b.minX, xs[0] - r, y - r, y + r],
    [xs[0] + r, xs[1] - r, y - r, y + r],
    [xs[1] + r, b.maxX, y - r, y + r],
  ])
    input.obstacles.push({
      type: "rect",
      center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
      width: x1 - x0,
      height: y1 - y0,
      layers: ["bottom"],
      connectedTo: ["OTHER"],
    })
  const before = structuredClone({ input, native })
  const solve = (reservedEscapes?: Trace[]) => {
    const work = matchNativeCarrierSignals(input, [], {
      reservedEscapes,
      gridStep: 0.1,
      fineGridStep: 0.1,
      maxPasses: 2,
      maxLocalPasses: 2,
      maxExpansionsPerRoute: 100000,
    })
    let state = work.next(),
      steps = 0
    try {
      while (!state.done && steps++ < 10000) state = work.next()
      expect(state.done).toBe(true)
      return state.value as Trace[] | null
    } finally {
      if (!state.done) work.return(null)
    }
  }
  expect(solve()).toBeNull()
  const traces = solve(native.traces as Trace[])!
  expect(traces).toHaveLength(1)
  expect(
    traces[0].route
      .filter((p) => p.route_type === "via")
      .map((p) => ({ x: p.x, y: p.y })),
  ).toEqual(vias.map((p) => ({ x: p.x, y: p.y })))
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: input,
      routedSrj: { ...input, traces },
    } as never).valid,
  ).toBe(true)
  expect(
    validateRoutedCopperDrc({
      inputSrj: input,
      routedSrj: { ...input, traces },
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    } as never).valid,
  ).toBe(true)
  expect({ input, native }).toEqual(before)
  await expect(
    getSvgFromGraphicsObject({
      title: "1/1 native carrier; reserved through-via sites preserved",
      circles: vias.map((p) => ({
        center: p,
        radius: 0.15,
        fill: "#45d",
        stroke: "#45d",
      })),
      lines: traces.flatMap((t) => {
        const lines: Array<{
          points: Array<{ x: number; y: number }>
          strokeColor: string
          strokeWidth: number
        }> = []
        let points: Array<{ x: number; y: number }> = [],
          layer = ""
        const flush = () => {
          if (points.length > 1)
            lines.push({
              points,
              strokeColor: layer === "top" ? "#e90" : "#45d",
              strokeWidth: 0.1,
            })
          points = []
        }
        for (const p of t.route) {
          if (p.route_type !== "wire") {
            flush()
            continue
          }
          if (layer !== p.layer) {
            flush()
            layer = p.layer
          }
          points.push(p)
        }
        flush()
        return lines
      }),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
})
