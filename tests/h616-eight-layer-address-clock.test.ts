import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import {
  BusLanesPipelineSolver,
  type Connection,
  type SimpleRouteJson,
} from "../lib"
import { expectCompletedRoutingWithSuppliedCopper } from "./fixtures/expect-completed-routing"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

test("matches H616 address, control and clock on eight layers", async (): Promise<void> => {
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
  // Copper is only drawn after it passes every acceptance check.
  if (solver.solved)
    expectCompletedRoutingWithSuppliedCopper(solver, {
      original,
      suppliedConnections: fixedConnections,
    })

  // The failed baseline shows the native pads and the data bytes routed
  // before this phase, and no candidate copper.
  await expectEightLayerDdrSnapshot({
    circuit,
    traces: [...input.traces!, ...(solver.solved ? solver.traces : [])],
    notes: [
      solver.solved
        ? "31/31 address, control and clock lanes routed within 0.8 mm of the clock; DRC passed"
        : "FAILED: 0/31 address, control and clock lanes accepted: insufficient tuning clearance",
    ],
    testPath: import.meta.path,
  })
  expect(solver.solved).toBe(true)
}, 3_600_000)
