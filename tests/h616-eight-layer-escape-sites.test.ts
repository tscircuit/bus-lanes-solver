import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import type { AnyCircuitElement } from "circuit-json"
import { BusLanesPipelineSolver, type SimpleRouteJson } from "../lib"
import { expectEightLayerDdrSnapshot } from "./fixtures/expect-eight-layer-ddr-snapshot"

// The H616 data-byte request as Core sends it, before any via site is kept
// free for the package pads that later requests still connect.
test("H616 data bytes stop with separate pair approaches when no escape site is reserved", async (): Promise<void> => {
  const { input, circuit } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-eight-layer-data-bytes-without-reservations.json.gz",
          import.meta.url,
        ),
      ),
    ).toString("utf8"),
  ) as { input: SimpleRouteJson; circuit: AnyCircuitElement[] }
  expect(input.connections).toHaveLength(22)
  const solver = new BusLanesPipelineSolver(input)
  solver.solve()
  expect(solver.solved).toBe(false)
  expect(solver.error).toBe(
    "Pair approaches still separate outside native package fanouts",
  )

  await expectEightLayerDdrSnapshot({
    circuit,
    traces: [],
    notes: [
      "FAILED: 0/22 data lanes routed",
      "Pair approaches still separate outside native package fanouts",
    ],
    testPath: import.meta.path,
    viewport: { minX: -16, maxX: 6, minY: 8, maxY: 21 },
  })
}, 900_000)
