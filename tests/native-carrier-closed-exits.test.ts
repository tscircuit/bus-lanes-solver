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
import type { SimpleRouteJson } from "../lib/types"

test("native timing banks recover package exits blocked by neighboring copper", async () => {
  const pads = Array.from({ length: 6 }, (_, index) => ({
    x: ((index % 3) - 1) * 0.65,
    y: (Math.floor(index / 3) - 0.5) * 0.65,
    name: `D${index}`,
  }))
  const input: SimpleRouteJson = {
    layerCount: 4,
    allowedLayers: ["inner1"],
    minTraceWidth: 0.1,
    minTraceToPadEdgeClearance: 0.1,
    minViaPadDiameter: 0.3,
    minViaHoleDiameter: 0.1,
    allowViaInPad: false,
    bounds: { minX: -8, maxX: 8, minY: -3, maxY: 3 },
    connections: pads.map((pad) => ({
      name: pad.name,
      pointsToConnect: [
        { x: -5 + pad.x, y: pad.y, layer: "top" },
        { x: 5 + pad.x, y: pad.y, layer: "top" },
      ],
    })),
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
  const before = structuredClone(input)
  const matching = matchNativeCarrierSignals(input, [], {
    adaptiveRepair: true,
    gridStep: 0.1,
    fineGridStep: 0.05,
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
  expect(traces).toHaveLength(6)
  const routed = { ...input, traces }
  const validation = {
    inputSrj: getFanoutValidationSrj(input),
    routedSrj: getFanoutValidationSrj(routed),
  }
  expect(
    validateOriginalEndpointConnectivity(validation).connectedConnectionCount,
  ).toBe(6)
  expect(validateRoutedCopperDrc({ ...validation, clearance: 0.1 }).valid).toBe(
    true,
  )
  expect(
    traces.every((trace) => joinedSignalGeometryIsValid({ input, trace })),
  ).toBe(true)
  expect(busLengthReports(input, traces)).toMatchObject([
    { aboveMinimumLength: true, withinLengthLimit: true, matched: true },
  ])
  expect(input).toEqual(before)
  const obstacles = getObstacleGraphics(input.obstacles)
  await expect(
    getSvgFromGraphicsObject({
      texts: [
        {
          x: -6,
          y: 2.5,
          color: "#111827",
          fontSize: 0.23,
          anchorSide: "bottom_left",
          text: "6/6 native carriers, 20–20.4 mm; connectivity and DRC passed",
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
