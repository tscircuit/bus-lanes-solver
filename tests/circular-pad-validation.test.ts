import { expect, test } from "bun:test"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import type { SimpleRouteJson } from "../lib/types"

test("native circular pads retain their actual clearance boundary", () => {
  const points = [
    { x: -0.8, y: -0.32, layer: "top" },
    { x: -0.32, y: -0.8, layer: "top" },
  ]
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    bounds: { minX: -1, maxX: 1, minY: -1, maxY: 1 },
    connections: [{ name: "signal", pointsToConnect: points }],
    obstacles: [
      {
        type: "oval",
        center: { x: 0, y: 0 },
        width: 1,
        height: 1,
        layers: ["top", "bottom"],
        connectedTo: ["ground"],
      },
    ],
  }
  const before = structuredClone(input)
  const routed = {
    ...input,
    traces: [
      {
        type: "pcb_trace" as const,
        pcb_trace_id: "signal",
        connection_name: "signal",
        route: points.map((point) => ({
          ...point,
          route_type: "wire" as const,
          width: 0.1,
        })),
      },
    ],
  }
  const args = {
    inputSrj: getFanoutValidationSrj(input),
    routedSrj: getFanoutValidationSrj(routed),
  }
  expect(validateOriginalEndpointConnectivity(args).valid).toBe(true)
  expect(validateRoutedCopperDrc({ ...args, clearance: 0.1 }).valid).toBe(true)
  const crossing = {
    ...routed,
    traces: [
      {
        ...routed.traces[0],
        route: [
          {
            route_type: "wire" as const,
            x: -0.8,
            y: 0,
            layer: "top",
            width: 0.1,
          },
          {
            route_type: "wire" as const,
            x: 0.8,
            y: 0,
            layer: "top",
            width: 0.1,
          },
        ],
      },
    ],
  }
  expect(
    validateRoutedCopperDrc({
      inputSrj: args.inputSrj,
      routedSrj: getFanoutValidationSrj(crossing),
      clearance: 0.1,
    }).valid,
  ).toBe(false)
  expect(input).toEqual(before)
})
