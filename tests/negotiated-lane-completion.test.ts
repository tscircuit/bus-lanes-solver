import { expect, test } from "bun:test"
import { NegotiatedLaneSolver } from "../lib/negotiated-lane-solver"
import type { SimpleRouteJson } from "../lib/types"

const input: SimpleRouteJson = {
  layerCount: 2,
  minTraceWidth: 0.1,
  bounds: { minX: -2, maxX: 12, minY: -3, maxY: 4 },
  obstacles: [],
  connections: [
    {
      name: "data",
      pointsToConnect: [
        { x: 0, y: 0, layer: "top" },
        { x: 10, y: 0, layer: "top" },
      ],
    },
    {
      name: "clock",
      pointsToConnect: [
        { x: 0, y: 1, layer: "top" },
        { x: 10, y: 1, layer: "top" },
      ],
    },
  ],
}

test("custom stages must cover each requested connection exactly once", () => {
  expect(
    () =>
      new NegotiatedLaneSolver(input, { stages: [{ connectionNames: [] }] }),
  ).toThrow("missing")
  expect(
    () =>
      new NegotiatedLaneSolver(input, {
        stages: [{ connectionNames: ["data"] }],
      }),
  ).toThrow("clock")
  expect(
    () =>
      new NegotiatedLaneSolver(input, {
        stages: [{ connectionNames: ["data", "clock", "ghost"] }],
      }),
  ).toThrow("unknown")
  expect(
    () =>
      new NegotiatedLaneSolver(input, {
        stages: [
          { connectionNames: ["data", "clock"] },
          { connectionNames: ["data"] },
        ],
      }),
  ).toThrow("duplicate")
})

test("final validation cannot accept an empty route after stage mutation", () => {
  const solver = new NegotiatedLaneSolver(input)
  solver.stages = [{ connectionNames: [] }]
  solver.solve()
  expect(solver.solved).toBe(false)
  expect(solver.failed).toBe(true)
  expect(solver.error).toContain("connectivity")
})

test("complete custom stages route both connections without mutating the request", () => {
  const original = structuredClone(input)
  const options = {
    stages: [{ connectionNames: ["data", "clock"] }],
    attemptsPerStage: 1,
  }
  const originalOptions = structuredClone(options)
  const solver = new NegotiatedLaneSolver(input, options)
  solver.solve()
  expect(solver.error).toBeNull()
  expect(solver.solved).toBe(true)
  expect(solver.traces).toHaveLength(2)
  expect(input).toEqual(original)
  expect(options).toEqual(originalOptions)
})

test("final validation rejects disconnected supplied copper even when trace names match", () => {
  const solver = new NegotiatedLaneSolver({
    ...input,
    traces: input.connections.map((connection) => ({
      type: "pcb_trace",
      pcb_trace_id: `partial_${connection.name}`,
      connection_name: connection.name,
      route: [
        {
          route_type: "wire",
          x: 0,
          y: connection.pointsToConnect[0].y,
          width: 0.1,
          layer: "top",
        },
        {
          route_type: "wire",
          x: 5,
          y: connection.pointsToConnect[0].y,
          width: 0.1,
          layer: "top",
        },
      ],
    })),
  })
  solver.stages = []
  solver.solve()
  expect(solver.solved).toBe(false)
  expect(solver.failed).toBe(true)
  expect(solver.error).toContain("connectivity")
})

test("separate stages and vertical transposition both retain complete connectivity", () => {
  const verticalInput = {
    ...input,
    bounds: { minX: -3, maxX: 4, minY: -2, maxY: 12 },
    connections: input.connections.map((connection) => ({
      ...connection,
      pointsToConnect: connection.pointsToConnect.map((terminal) => ({
        ...terminal,
        x: terminal.y,
        y: terminal.x,
      })),
    })),
  }
  const solver = new NegotiatedLaneSolver(verticalInput, {
    stages: [{ connectionNames: ["data"] }, { connectionNames: ["clock"] }],
    attemptsPerStage: 1,
  })
  solver.solve()
  expect(solver.error).toBeNull()
  expect(solver.solved).toBe(true)
  expect(solver.traces).toHaveLength(2)
})
