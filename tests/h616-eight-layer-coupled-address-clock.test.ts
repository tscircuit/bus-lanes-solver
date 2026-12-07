import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import {
  BusLanesPipelineSolver,
  type Connection,
  type SimpleRouteJson,
} from "../lib"
import { pairCouplingReports } from "../lib/pair-coupling"
import { expectCompletedRoutingWithSuppliedCopper } from "./fixtures/expect-completed-routing"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

test("routes H616 address and control around a coupled clock pair", async (): Promise<void> => {
  const { input, fixedConnections, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-coupled-address-clock.json.gz",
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
  expect(fixedConnections).toHaveLength(22)
  expect(solver.solved).toBe(true)
  expectCompletedRoutingWithSuppliedCopper(solver, {
    original,
    suppliedConnections: fixedConnections,
  })

  const clockReports = pairCouplingReports(input, solver.traces)
  expect(clockReports).toHaveLength(1)
  const clockUncoupledLength = Math.max(
    ...clockReports[0]!.conductors.map(
      (conductor) => conductor.uncoupledLengthMm,
    ),
  )
  expect(clockUncoupledLength).toBeLessThanOrEqual(7.5)

  await expectEightLayerDdrSnapshot({
    circuit,
    traces: [...input.traces!, ...solver.traces],
    notes: [
      "31/31 address, control and clock lanes routed within 0.8 mm of the clock; DRC passed",
      `Clock pair uncoupled ${clockUncoupledLength.toFixed(1)} mm of 7.5 mm`,
    ],
    testPath: import.meta.path,
    // The address lanes run below the pad rows the data bytes use.
    viewport: { minX: -16, maxX: 6, minY: 2, maxY: 21 },
  })
}, 3_600_000)
