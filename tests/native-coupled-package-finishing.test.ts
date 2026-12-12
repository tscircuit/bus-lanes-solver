import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import { negotiateLanes } from "../lib/negotiate-lanes"
import { fixedCopper } from "../lib/vector-scene"
import type { SimpleRouteJson } from "../lib/types"

test("finishes the H616 strobe corridor before ordinary lanes occupy its approaches", () => {
  const captureUrl = new URL(
    "./fixtures/h616-native-mean-coupling/negotiation.json.gz",
    import.meta.url,
  )
  const bytes = gunzipSync(readFileSync(captureUrl))
  const { input } = JSON.parse(bytes.toString()) as { input: SimpleRouteJson }
  const pair = input.differentialPairs![0]
  const connections = input.connections.filter((connection) =>
    pair.connectionNames.includes(connection.name),
  )
  const routing = negotiateLanes({
    input,
    connections,
    fixedCopper: fixedCopper(input),
    pairedTraces: [],
    traceWidths: new Map(
      connections.map((connection) => [
        connection.name,
        connection.nominalTraceWidth!,
      ]),
    ),
  })
  let result = routing.next()
  while (!result.done) result = routing.next()
  expect(result.value).toHaveLength(2)
  const [report] = exteriorPairSpacingReports(
    { ...input, differentialPairs: [pair] },
    result.value!,
  )
  expect(report.applicable).toBe(true)
  expect(report.matched).toBe(true)
}, 30000)
