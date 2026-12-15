import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { BusLanesSolver } from "../../lib"
import { effectiveCarrierLayers } from "../../lib/effective-carrier-layers"
import { distance } from "../../lib/geometry"
import { selectBranchAttachment } from "../../lib/select-branch-attachment"
import type { SimpleRouteJson, Terminal } from "../../lib/types"

test("STM32MP157 VTT termination tap attaches to the fly-by trunk", async (): Promise<void> => {
  const { input, terminal } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "../fixtures/stm32mp157-vtt-tap-attachment.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as { input: SimpleRouteJson; terminal: Terminal }
  const [connection] = input.connections
  if (!connection) throw Error("Fixture has no tap connection")

  // Trunk vias on the tap's net, nearest first, as routeMultiTerminalBuses
  // offers them to selectBranchAttachment.
  const layerNames = getCopperLayerNames(input.layerCount)
  const carrierLayers = effectiveCarrierLayers(input, connection)
  const trunkVias: Terminal[] = (input.traces ?? [])
    .filter((trace) => trace.connection_name === connection.name)
    .flatMap((trace) =>
      trace.route.flatMap((point) => {
        if (point.route_type !== "via") return []
        const layers = getRouteViaSpanLayers({
          fromLayer: point.from_layer,
          toLayer: point.to_layer,
          layers: point.layers,
          layerNames,
          allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
        })
        if (
          !layers.includes(terminal.layer) ||
          !layers.some(
            (layer) =>
              layer !== terminal.layer && carrierLayers.includes(layer),
          )
        )
          return []
        return [{ x: point.x, y: point.y, layer: terminal.layer, layers }]
      }),
    )
    .sort((a, b) => distance(a, terminal) - distance(b, terminal))
  const [nearest] = trunkVias
  if (!nearest) throw Error("Fixture has no trunk via")

  const selection = selectBranchAttachment({
    input,
    connection,
    terminal,
    attachments: trunkVias,
  })
  let step = selection.next()
  while (!step.done) step = selection.next()
  const attachment = step.value
  const stubMm = distance(attachment, terminal)
  // The inner-layer path to the nearest via, even with the trunk run to the
  // surface-reachable via added, is shorter than the surface detour.
  expect(attachment).toEqual(nearest)

  const window = {
    minX: Math.min(terminal.x, ...trunkVias.map((via) => via.x)) - 3,
    maxX: Math.max(terminal.x, ...trunkVias.map((via) => via.x)) + 3,
    minY: Math.min(terminal.y, ...trunkVias.map((via) => via.y)) - 3,
    maxY: Math.max(terminal.y, ...trunkVias.map((via) => via.y)) + 3,
  }
  const graphics = new BusLanesSolver({
    ...input,
    bounds: window,
    connections: [],
    obstacles: input.obstacles.filter((obstacle) =>
      isInside({ point: obstacle.center, window }),
    ),
    // Show the tap's own net on every layer and other copper on the tap's
    // layer, cut to the window.
    traces: (input.traces ?? []).flatMap((trace) => {
      const shown = trace.route.map(
        (point) =>
          isInside({ point, window }) &&
          (trace.connection_name === connection.name ||
            ("layer" in point && point.layer === terminal.layer)),
      )
      const runs: (typeof trace)[] = []
      let start = 0
      for (let index = 0; index <= trace.route.length; index++) {
        if (index < trace.route.length && shown[index]) continue
        if (index - start > 1)
          runs.push({
            ...trace,
            pcb_trace_id: `${trace.pcb_trace_id}_${runs.length}`,
            route: trace.route.slice(start, index),
          })
        start = index + 1
      }
      return runs
    }),
  }).visualize()
  graphics.title = `STM32MP157 VTT tap ${connection.name}: trunk via ${stubMm.toFixed(2)} mm away (nearest ${distance(nearest, terminal).toFixed(2)} mm)`
  graphics.lines = [
    ...(graphics.lines ?? []),
    {
      points: [terminal, attachment],
      strokeColor: "#e11d48",
      strokeWidth: 0.15,
      strokeDash: "0.4 0.2",
    },
  ]
  graphics.points = [
    ...(graphics.points ?? []),
    { ...terminal, color: "#e11d48", label: "VTT termination tap" },
    { ...attachment, color: "#e11d48", label: "Chosen trunk via" },
    { ...nearest, color: "#2563eb", label: "Nearest trunk via" },
  ]
  graphics.texts = [
    {
      x: window.minX,
      y: window.maxY + 0.5,
      text: graphics.title,
      color: "#111827",
      fontSize: 0.8,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
})

function isInside({
  point,
  window,
}: {
  point: { x: number; y: number }
  window: { minX: number; maxX: number; minY: number; maxY: number }
}): boolean {
  return (
    point.x >= window.minX &&
    point.x <= window.maxX &&
    point.y >= window.minY &&
    point.y <= window.maxY
  )
}
