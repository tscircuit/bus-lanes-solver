import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import {
  BusLanesPipelineSolver,
  BusLanesSolver,
  type Connection,
  type SimpleRouteJson,
} from "../../lib"
import type { LaterRoutingRequest, Terminal } from "../../lib/types"
import { nativeValidationSrj } from "../fixtures/expect-completed-routing"
import { getPadEscape } from "../../lib/pad-escape"

type SealedPad = { connection: Connection; terminal: Terminal }

// Olimex A13 DDR3, Core's `routing` attempt: the request Core hands to the
// solver for the first RAM-side data byte, with both CPU-side bytes supplied
// as traces, and the two later phases (second RAM byte, then everything else)
// as its later routing requests. Board coordinates in mm, +X right, +Y up.
// The RAM (U200) is on the left and the A13 (U100) on the right.
const fixtureUrl = (name: string): URL =>
  new URL(
    `../fixtures/a13-ram-bytes-pending-pad-escape/${name}`,
    import.meta.url,
  )
const ramByte0Request = JSON.parse(
  gunzipSync(
    readFileSync(fixtureUrl("ram-byte0-request.srj.json.gz")),
  ).toString(),
) as SimpleRouteJson
const laterRoutingRequests = JSON.parse(
  gunzipSync(
    readFileSync(fixtureUrl("later-routing-requests.json.gz")),
  ).toString(),
) as LaterRoutingRequest[]
const fixedConnections = JSON.parse(
  readFileSync(fixtureUrl("fixed-connections.json"), "utf8"),
) as Connection[]

test("A13 RAM bytes leave every pad of the remaining phase an escape", async (): Promise<void> => {
  const [ramByte1Phase, remainingPhase] = laterRoutingRequests
  const first = new BusLanesPipelineSolver(ramByte0Request, {
    laterRoutingRequests,
  })
  first.solve()
  expect(first.error).toBeNull()
  expect(first.solved).toBe(true)

  const ramByte1Request: SimpleRouteJson = {
    ...ramByte0Request,
    connections: ramByte1Phase!.connections,
    buses: ramByte1Phase!.buses,
    traces: first.getOutput().traces,
  }
  const second = new BusLanesPipelineSolver(ramByte1Request, {
    laterRoutingRequests: [remainingPhase!],
    // Core hands the first byte's plan to the request it was made for.
    plannedRoute: first.nextRequestPlannedRoute,
  })
  second.solve()
  expect(second.error).toBeNull()
  expect(second.solved).toBe(true)
  // The first byte planned the second, found the two pads the pair would
  // seal, and rerouted itself around a plan that keeps a via site of each.
  expect(first.stats.protectedPcbPortIds).toEqual([
    "pcb_port_76",
    "pcb_port_15",
  ])
  expect(second.stats.reusedPlannedRoute).toBe(true)

  const routed = second.getOutput()
  expect(routed.traces).toHaveLength(32)
  expect(routed.traces!.slice(0, 16)).toEqual(ramByte0Request.traces!)
  const routedConnections = [
    ...fixedConnections,
    ...ramByte0Request.connections,
    ...ramByte1Request.connections,
  ]
  const native = {
    inputSrj: nativeValidationSrj({
      ...ramByte0Request,
      connections: routedConnections,
    }),
    routedSrj: nativeValidationSrj({
      ...routed,
      connections: routedConnections,
    }),
  }
  const connectivity = validateOriginalEndpointConnectivity(native)
  expect(connectivity.valid).toBe(true)
  expect(connectivity.connectedConnectionCount).toBe(32)
  expect(
    validateRoutedCopperDrc({
      ...native,
      clearance: ramByte0Request.minTraceToPadEdgeClearance!,
    }).valid,
  ).toBe(true)

  // The remaining phase starts from these pads. A pad is sealed when the
  // routed bytes leave it neither a via site nor a way out on its own layer.
  expect(remainingPhase!.connections).toHaveLength(64)
  const sealed: SealedPad[] = remainingPhase!.connections.flatMap(
    (connection) =>
      connection.pointsToConnect.flatMap((terminal, end) =>
        getPadEscape({
          input: { ...routed, connections: [connection] },
          connection,
          end,
          viaTargetLayer: "bottom",
        }) === null
          ? [{ connection, terminal }]
          : [],
      ),
  )
  expect(
    sealed.map((pad) => `${pad.connection.name} ${pad.terminal.pcb_port_id}`),
  ).toEqual([])

  const graphics = new BusLanesSolver(routed).visualize()
  const left = Math.min(
    ...routed.obstacles.map((o) => o.center.x - o.width / 2),
  )
  const top = Math.max(
    ...routed.obstacles.map((o) => o.center.y + o.height / 2),
  )
  graphics.circles = [
    ...(graphics.circles ?? []),
    ...sealed.map((pad) => ({
      center: { x: pad.terminal.x, y: pad.terminal.y },
      radius: 0.5,
      fill: "rgba(220, 38, 38, 0.45)",
      label: `${pad.connection.name}: no escape left`,
    })),
  ]
  graphics.texts = [
    {
      x: left,
      y: top + 1.6,
      text: `Both RAM bytes routed (32 of 32 bus signals); they seal ${sealed.length} of the pads the remaining phase starts from`,
      color: sealed.length ? "#b91c1c" : "#166534",
      fontSize: 0.55,
      anchorSide: "bottom_left",
    },
    {
      x: left,
      y: top + 0.8,
      text: sealed.length
        ? `Filled red: ${sealed.map((pad) => pad.connection.name).join(", ")} has no via site and no way out on its own layer`
        : "Every pad of the remaining 64 connections keeps a via site or a way out on its own layer",
      color: "#374151",
      fontSize: 0.45,
      anchorSide: "bottom_left",
    },
  ]
  await expect(
    getSvgFromGraphicsObject(graphics, { backgroundColor: "white" }),
  ).toMatchSvgSnapshot(import.meta.path)
}, 900_000)
