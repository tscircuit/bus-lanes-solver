import { expect, test } from "bun:test"
import { FailedSurfaceRows } from "../lib/failed-surface-rows"
import { gridBanks, surfaceEscapes } from "../lib/multi-row-bank"
import { getBankContext } from "../lib/route-bus-bank"
import type { SimpleRouteJson } from "../lib/types"

test("an escape row is retried when a blocked pad becomes accessible", () => {
  const connections = [0, 1, 2, 3].map((i) => ({
    name: `D${i}`,
    pointsToConnect: [
      { x: 1, y: 1 + i * 0.4, layer: "top", pcb_port_id: `a${i}` },
      { x: 9, y: 1 + i * 0.4, layer: "top", pcb_port_id: `b${i}` },
    ],
  }))
  const input: SimpleRouteJson = {
    layerCount: 2,
    minTraceWidth: 0.1,
    minViaPadDiameter: 0.3,
    defaultObstacleMargin: 0.1,
    bounds: { minX: 0, minY: 0, maxX: 11, maxY: 6 },
    connections,
    buses: [{ busId: "data", connectionNames: connections.map((c) => c.name) }],
    obstacles: connections.flatMap(({ pointsToConnect }) =>
      pointsToConnect.map((center) => ({
        type: "rect" as const,
        center,
        width: 0.7,
        height: 0.3,
        layers: ["top"],
        connectedTo: pointsToConnect.map((p) => p.pcb_port_id),
      })),
    ),
  }
  const bank = gridBanks(getBankContext(input)!).find(Boolean)!
  const landing = bank.landings.next().value!
  const failures = new FailedSurfaceRows()
  const run = () =>
    surfaceEscapes({ bank, landing, failed: failures.forBank(bank) })
  const pad = bank.starts[0]
  const owner = bank.fixed[pad]
  bank.fixed[pad] = -1
  expect(Array.from(run()).length).toBeGreaterThan(0)
  expect(run().next().done).toBe(true)

  bank.fixed[pad] = owner
  const retry = run()
  let result = retry.next()
  while (!result.done) result = retry.next()
  expect(result.value).toHaveLength(connections.length)
})
