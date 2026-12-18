import "bun-match-svg"
import { expect, test } from "bun:test"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { getObstacleGraphics } from "../lib/get-obstacle-graphics"
import { joinedSignalGeometryIsValid } from "../lib/joined-signal-geometry"
import { matchNativeCarrierSignals } from "../lib/match-native-carrier-signals"
import { busLengthReports } from "../lib/route-lengths"
import { pairCouplingReports } from "../lib/pair-coupling"
import type { SimpleRouteJson, Trace, Wire, Via } from "../lib/types"

const wire = (x: number, y: number, layer = "inner1"): Wire => ({
  route_type: "wire",
  x,
  y,
  layer,
  width: 0.106,
})
const via = (
  x: number,
  y: number,
  from_layer: string,
  to_layer: string,
): Via => ({
  route_type: "via",
  x,
  y,
  from_layer,
  to_layer,
  layers: ["top", "inner1", "inner2", "bottom"],
  via_diameter: 0.3,
  via_hole_diameter: 0.1,
})

test("native timing banks recover package exits blocked by neighboring copper", async () => {
  const pads = Array.from({ length: 6 }, (_, index) => ({
    x: ((index % 3) - 1) * 0.65,
    y: (Math.floor(index / 3) - 0.5) * 0.65,
    name: `D${index}`,
  }))
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.106,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: false,
    bounds: { minX: -9, maxX: 9, minY: -10, maxY: 10 },
    connections: [
      ...pads.map((pad) => ({
        name: pad.name,
        pointsToConnect: [
          { x: -5 + pad.x, y: pad.y, layer: "top" },
          { x: 5 + pad.x, y: pad.y, layer: "top" },
        ],
      })),
      ...[1, -1].map((side, index) => ({
        name: index ? "N" : "P",
        pointsToConnect: [
          { x: -6, y: 2.4 + side * 0.3, layer: "top" },
          { x: 6, y: 2.4 + side * 0.3, layer: "top" },
        ],
      })),
    ],
    differentialPairs: [
      {
        connectionNames: ["P", "N"],
        traceGap: 0.2122,
        lengthTolerance: 0.1,
        maxUncoupledLength: 2,
      },
    ],
    obstacles: [
      ...[-5, 5].flatMap((x, side) =>
        pads.map((pad) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `package_${side}`,
          center: { x: x + pad.x, y: pad.y },
          width: 0.4,
          height: 0.4,
          layers: ["top"],
          connectedTo: [pad.name],
        })),
      ),
      ...[-6, 6].flatMap((x, index) =>
        [1, -1].map((side, pinIndex) => ({
          type: "rect",
          shape: "circle" as const,
          componentId: `package_${index}`,
          center: { x, y: 2.4 + side * 0.3 },
          width: 0.2,
          height: 0.2,
          layers: ["top"],
          connectedTo: [pinIndex ? "N" : "P"],
        })),
      ),
      ...[-1, 1].map((side) => ({
        type: "rect",
        center: { x: side * 3.75, y: side * -0.4 },
        width: 0.4,
        height: 0.4,
        layers: ["top", "inner1", "inner2", "bottom"],
        connectedTo: [],
      })),
    ],
    buses: [
      {
        busId: "DATA",
        connectionNames: pads.map((pad) => pad.name),
        minLength: 20,
        maxLength: 20.4,
        maxLengthSkew: 0.4,
      },
    ],
  }
  const paired = [1, -1].map<Trace>((side, index) => ({
    type: "pcb_trace",
    pcb_trace_id: index ? "N" : "P",
    connection_name: index ? "N" : "P",
    coupledSection: [4, 5],
    route: [
      wire(-6, 2.4 + side * 0.3, "top"),
      wire(-5.7, 2.4 + side * 0.3, "top"),
      via(-5.7, 2.4 + side * 0.3, "top", "inner1"),
      wire(-5.7, 2.4 + side * 0.3),
      wire(-5.5591, 2.4 + side * 0.1591),
      wire(5.5591, 2.4 + side * 0.1591),
      wire(5.7, 2.4 + side * 0.3),
      via(5.7, 2.4 + side * 0.3, "inner1", "top"),
      wire(5.7, 2.4 + side * 0.3, "top"),
      wire(6, 2.4 + side * 0.3, "top"),
    ],
  }))
  const before = structuredClone({ input, paired })
  const matching = matchNativeCarrierSignals(input, paired, {
    adaptiveRepair: true,
    gridStep: 0.053,
    fineGridStep: 0.0265,
    // The caller's search box also covers a wider-gap cohort.
    routingBounds: { minX: -9, maxX: 9, minY: -6.856, maxY: 9.131 },
    maxPasses: 1,
    maxLocalPasses: 1,
    maxExpansionsPerRoute: 50000,
    maxTuningCandidates: 2048,
    busTargetLengths: { DATA: 20.4 },
  })
  let result = matching.next()
  while (!result.done) result = matching.next()
  expect(result.value).not.toBeNull()
  const traces = result.value!
  expect(traces).toHaveLength(8)
  expect(traces.slice(0, 2)).toEqual(paired)
  expect(
    pairCouplingReports(input, traces).every((report) => report.matched),
  ).toBe(true)
  const routed = { ...input, traces }
  const validation = {
    inputSrj: getFanoutValidationSrj(input),
    routedSrj: getFanoutValidationSrj(routed),
  }
  expect(
    validateOriginalEndpointConnectivity(validation).connectedConnectionCount,
  ).toBe(8)
  expect(validateRoutedCopperDrc({ ...validation, clearance: 0.1 }).valid).toBe(
    true,
  )
  expect(
    traces.every((trace) => joinedSignalGeometryIsValid({ input, trace })),
  ).toBe(true)
  expect(busLengthReports(input, traces)).toMatchObject([
    { aboveMinimumLength: true, withinLengthLimit: true, matched: true },
  ])
  expect({ input, paired }).toEqual(before)
  const obstacles = getObstacleGraphics(input.obstacles)
  await expect(
    getSvgFromGraphicsObject({
      texts: [
        {
          x: -6,
          y:
            Math.max(
              ...traces.flatMap((trace) => trace.route.map((point) => point.y)),
            ) + 0.6,
          color: "#111827",
          fontSize: 0.23,
          anchorSide: "bottom_left",
          text: "8/8 connected; 6 banks matched, paired copper preserved; DRC passed",
        },
      ],
      rects: obstacles.rects,
      circles: [
        ...obstacles.circles.map((pad) => ({
          ...pad,
          fill: "#ddd",
          stroke: "#888",
        })),
        ...traces.flatMap((trace) =>
          trace.route
            .filter((point) => point.route_type === "via")
            .map((point) => ({
              center: point,
              radius: 0.15,
              fill: "#45d",
            })),
        ),
      ],
      lines: traces.flatMap((trace) =>
        trace.route.flatMap((point, index, route) => {
          const previous = route[index - 1]
          if (
            point.route_type !== "wire" ||
            (previous?.route_type === "wire" && previous.layer === point.layer)
          )
            return []
          const points = [point]
          for (const next of route.slice(index + 1)) {
            if (next.route_type !== "wire" || next.layer !== point.layer) break
            points.push(next)
          }
          return [
            {
              points,
              strokeColor: point.layer === "top" ? "#e90" : "#45d",
              strokeWidth: point.width,
            },
          ]
        }),
      ),
    }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 30000)
