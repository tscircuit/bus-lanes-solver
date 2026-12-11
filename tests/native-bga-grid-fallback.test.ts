import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { negotiateLanes } from "../lib/negotiate-lanes"
import { fixedCopper, routeCopper, VectorScene } from "../lib/vector-scene"
import type { ConnectionName, SimpleRouteJson, Trace } from "../lib/types"

test("recovers a real H616 lane through a channel missed by the raster", () => {
  const captureUrl = new URL(
    "./fixtures/h616-native-mean-coupling/negotiation.json.gz",
    import.meta.url,
  )
  const bytes = gunzipSync(readFileSync(captureUrl))
  const fixture = JSON.parse(bytes.toString()) as {
    input: SimpleRouteJson
    pairedTraces: Trace[]
    blockedConnectionName: ConnectionName
  }
  const connection = fixture.input.connections.find(
    (connection) => connection.name === fixture.blockedConnectionName,
  )!
  const width = connection.nominalTraceWidth!
  const copper = [
    ...fixedCopper(fixture.input),
    ...fixture.pairedTraces.flatMap(routeCopper),
  ]
  const routing = negotiateLanes({
    input: fixture.input,
    connections: [connection],
    fixedCopper: copper,
    pairedTraces: [],
    traceWidths: new Map([[connection.name, width]]),
  })
  let result = routing.next()
  while (!result.done) result = routing.next()
  expect(result.value).toHaveLength(1)
  expect(
    new VectorScene(fixture.input, connection, width, copper).pathVisible(
      result.value![0].route,
    ),
  ).toBe(true)
})
