import { distance } from "./geometry"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import type { Connection, Point, SimpleRouteJson, Terminal } from "./types"

type Axis = "x" | "y"
interface BankLane {
  connection: Connection
  from: Terminal
  to: Terminal
  launch: Point
  turn: Point
  landing: Point
}

export function bankViaClearance(input: SimpleRouteJson): number {
  return Math.max(
    input.minViaEdgeToPadEdgeClearance ?? 0,
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075,
  )
}

function padExit(
  input: SimpleRouteJson,
  { connection, terminal }: { connection: Connection; terminal: Terminal },
): { axis: Axis; reach: number } | undefined {
  // An SRJ can identify its SMT pads by port or trace without component IDs.
  const owners = getConnectionCopperOwners({ input, connection })
  const pad = input.obstacles.find(
    (o) =>
      o.layers.length === 1 &&
      o.layers[0] === terminal.layer &&
      distance(o.center, terminal) < 1e-6 &&
      o.connectedTo.some((id) => owners.has(id)),
  )
  if (
    !pad ||
    pad.shape === "circle" ||
    pad.width === pad.height ||
    (pad.ccwRotationDegrees ?? 0) % 90 !== 0
  )
    return
  const rotated = (pad.ccwRotationDegrees ?? 0) % 180 !== 0
  const horizontal = rotated ? pad.height > pad.width : pad.width > pad.height
  const reach =
    (Math.max(pad.width, pad.height) + (input.minViaPadDiameter ?? 0.6)) / 2 +
    bankViaClearance(input)
  return { axis: horizontal ? "x" : "y", reach }
}

/** Project a row of pins onto parallel 45° lanes in board mm. Either terminal
 * can be the bank end. The forward axis points from the bank to the far pads. */
export function projectBusBank(
  input: SimpleRouteJson,
  along: Axis,
): { lanes: BankLane[]; crossed: boolean } | undefined {
  const across = along === "x" ? "y" : "x"
  const origin = input.connections[0].pointsToConnect.find((p) =>
    input.connections.every((c) =>
      c.pointsToConnect.some((q) => q[along] === p[along]),
    ),
  )
  if (!origin) return
  const pins = input.connections.map((connection) => {
    const [a, b] = connection.pointsToConnect
    if (a[along] === origin[along]) return { connection, from: a, to: b }
    return { connection, from: b, to: a }
  })
  const forward = Math.sign(pins[0].to[along] - origin[along])
  const rise = Math.sign(pins[0].to[across] - pins[0].from[across]) || 1
  if (!forward) return
  pins.sort((a, b) => rise * (a.from[across] - b.from[across]))
  const crossed = pins.some(
    (pin, i) => i > 0 && rise * (pin.to[across] - pins[i - 1].to[across]) < 0,
  )
  const pitch = Math.min(
    ...pins.slice(1).map((pin, i) => distance(pin.from, pins[i].from)),
  )
  if (pitch <= 0) return

  const lanes: BankLane[] = []
  let previousDiagonal = Infinity
  for (const { connection, from, to } of pins) {
    const source = padExit(input, { connection, terminal: from })
    const target = padExit(input, { connection, terminal: to })
    if (!source || !target || source.axis !== along) return
    const launch = { ...from, [along]: from[along] + forward * source.reach }
    const landing = { ...to }
    if (target.axis === along) landing[along] -= forward * target.reach
    else landing[across] -= rise * target.reach

    // The forward coordinate minus the transverse coordinate is constant
    // along each diagonal. Stagger the far vias to keep the pin order through
    // the bend, even when the destination pins run in the opposite order.
    const diagonal = forward * landing[along] - rise * landing[across]
    const offset = Math.max(0, diagonal + pitch - previousDiagonal)
    if (offset > 1e-8 && target.axis !== along) return
    landing[along] -= forward * offset
    previousDiagonal = diagonal - offset
    const run = rise * (landing[across] - from[across])
    const turn = { ...from, [along]: landing[along] - forward * run }
    if (run < 0 || forward * (turn[along] - launch[along]) <= 0) return
    lanes.push({ connection, from, to, launch, turn, landing })
  }
  return { lanes, crossed }
}
