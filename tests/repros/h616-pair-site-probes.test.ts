import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib"
import { resiteUncoupledPairDogbones } from "../../lib/resite-uncoupled-pair-dogbones"
import type { SimpleRouteJson } from "../../lib/types"

type ResiteParams = Parameters<typeof resiteUncoupledPairDogbones>[0]

test("H616 coupled pair dogbone site choice search steps", async (): Promise<void> => {
  const params = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL("../fixtures/h616-pair-site-probes.json.gz", import.meta.url),
      ),
    ).toString(),
  ) as ResiteParams
  const pair = params.laneInput.differentialPairs![0]
  // Each yield is one step of a coupled-pair probe or a site placement.
  const search = resiteUncoupledPairDogbones(params)
  let searchSteps = 0
  let step = search.next()
  while (!step.done) {
    searchSteps++
    step = search.next()
  }
  const pairConnections = step.value.connections.filter((connection) =>
    pair.connectionNames.includes(connection.name),
  )
  // The matched site cannot couple; the pair moves to another site.
  expect(
    pairConnections.map((connection) => [
      connection.pointsToConnect[0].x,
      connection.pointsToConnect[0].y,
    ]),
  ).not.toEqual(
    params.laneInput.connections
      .filter((connection) => pair.connectionNames.includes(connection.name))
      .map((connection) => [
        connection.pointsToConnect[0].x,
        connection.pointsToConnect[0].y,
      ]),
  )

  const input: SimpleRouteJson = params.laneInput
  const graphics = new BusLanesSolver({
    ...input,
    connections: pairConnections,
    traces: [...(params.nativeInput.traces ?? []), ...step.value.escapes],
  }).visualize()
  graphics.title = `H616 pair ${pair.connectionNames.join(" / ")} site choice: ${searchSteps} search steps`
  graphics.texts = [
    {
      x: input.bounds.minX,
      y: input.bounds.maxY + 0.3,
      text: graphics.title,
      color: "#111827",
      fontSize: 0.35,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})
