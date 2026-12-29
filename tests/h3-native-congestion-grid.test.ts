import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  routeSurfaceBridge,
  type SurfaceBridgeOptions,
  type SurfaceBridgeRoute,
} from "../lib/route-surface-bridge"
import type { Connection, SimpleRouteJson } from "../lib/types"

test("H3 congestion uses the same cells with equivalent projected grid bounds", (): void => {
  const { input, connection, options } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h3-native-congestion-grid.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as {
    input: SimpleRouteJson
    connection: Connection
    options: SurfaceBridgeOptions
  }
  const history = options.history!
  history.values = history.values.map((plane) => Float32Array.from(plane))
  const { bounds, step } = history
  // The projector already allocates the final partial row and column. Extending
  // only its metadata to those cells changes neither copper nor grid samples.
  const projectedBounds = {
    ...bounds,
    maxX: bounds.minX + Math.ceil((bounds.maxX - bounds.minX) / step) * step,
    maxY: bounds.minY + Math.ceil((bounds.maxY - bounds.minY) / step) * step,
  }
  const routes: Array<SurfaceBridgeRoute | null> = []
  for (const gridBounds of [bounds, projectedBounds]) {
    const search = routeSurfaceBridge(input, connection, {
      ...options,
      history: { ...history, bounds: gridBounds },
    })
    let next = search.next()
    while (!next.done) next = search.next()
    expect(next.value).not.toBeNull()
    routes.push(next.value)
  }
  expect({
    congestionCells: history.values[0].length,
    sameRoute: JSON.stringify(routes[0]) === JSON.stringify(routes[1]),
  }).toMatchInlineSnapshot(`
    {
      "congestionCells": 110415,
      "sameRoute": true,
    }
  `)
}, 20000)
