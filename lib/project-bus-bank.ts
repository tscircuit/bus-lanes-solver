import { offsetPath } from "./coupled-pair-routing"
import type { BusBank } from "./get-bus-bank"
import { distance } from "./geometry"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import type { Connection, Point, SimpleRouteJson, Terminal } from "./types"

type Axis = "x" | "y"
export interface BankLane {
  connection: Connection
  from: Terminal
  launch: Point[]
  carrier: Point[]
  landing: Point[]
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

interface Frame {
  along: Axis
  signX: number
  signY: number
}

function toBoard(frame: Frame, path: Point[]): Point[] {
  return path.map(({ x, y }) => {
    if (frame.along === "x") return { x: frame.signX * x, y: frame.signY * y }
    return { x: frame.signY * y, y: frame.signX * x }
  })
}

/** In the local frame the connector is on the right and lanes go left,
 * then up. Mirror the finished paths back into board space in mm. */
export function projectBusBank(
  input: SimpleRouteJson,
  bank: BusBank,
): BankLane[] | undefined {
  const { along, across } = bank
  const pins = bank.pins.slice()
  const origin = pins[0].from
  const signX = Math.sign(origin[along] - pins[0].to[along])
  const signY = Math.sign(
    pins.reduce((sum, { from, to }) => sum + to[across] - from[across], 0),
  )
  if (!signX || !signY) return
  const frame = { along, signX, signY }
  if (signY < 0) pins.reverse()
  const diameter = input.minViaPadDiameter ?? 0.6
  const pitch = Math.max(
    diameter + bankViaClearance(input),
    (input.minViaHoleDiameter ?? 0.3) +
      (input.minViaHoleEdgeToViaHoleEdgeClearance ?? 0),
  )
  const span = (pins.length - 1) * pitch
  const startY =
    ((pins[0].from[across] + pins.at(-1)!.from[across]) * signY) / 2 - span / 2
  // Lines y=x+b or y=-x+b need sqrt(2) times the normal pitch.
  const diagonalPitch = pitch * Math.SQRT2
  let launchX = Infinity
  let maxIntercept = Infinity
  let minIntercept = -Infinity
  const ends = []
  for (const [index, { connection, from, to }] of pins.entries()) {
    const source = padExit(input, { connection, terminal: from })
    const target = padExit(input, { connection, terminal: to })
    if (source?.axis !== along || !target) return
    const y = signY * from[across]
    const shift = Math.abs(y - startY - index * pitch)
    launchX = Math.min(
      launchX,
      signX * from[along] - source.reach - shift - pitch,
    )
    const xEnd = signX * to[along],
      yEnd = signY * to[across]
    const intercept = yEnd - xEnd + index * diagonalPitch
    if (target.axis === along)
      minIntercept = Math.max(minIntercept, intercept + target.reach)
    else maxIntercept = Math.min(maxIntercept, intercept - target.reach)
    ends.push({ x: xEnd, y: yEnd, horizontal: target.axis === along, shift })
  }
  if (minIntercept > maxIntercept) return
  const first = Number.isFinite(maxIntercept) ? maxIntercept : minIntercept
  const elbows = ends.map(({ x, y, horizontal }, index) => {
    const intercept = first - index * diagonalPitch
    if (horizontal) return { x: y - intercept, y }
    return { x, y: x + intercept }
  })
  // Move the whole via row far enough from every elbow that no member
  // needs a private jog. All straight and diagonal sections are offsets.
  const startX = Math.min(...elbows.map((p, i) => p.x - i * pitch)) - pitch
  const landingY =
    startX + span + first - (pins.length - 1) * diagonalPitch - pitch
  const bend =
    Math.min(landingY + startX, launchX + startY) -
    (Math.SQRT2 - 1) * span -
    pitch
  if (bend <= startX + startY + (2 - Math.SQRT2) * span) return
  const spine = [
    { x: launchX, y: startY },
    { x: bend - startY, y: startY },
    { x: startX, y: bend - startX },
    { x: startX, y: landingY },
  ]
  const lanes: BankLane[] = []
  for (const [i, { connection, from }] of pins.entries()) {
    const carrier = offsetPath(spine, -i * pitch)
    const entry = carrier[0]
    const exit = carrier.at(-1)!
    const { y } = entry
    const { x } = exit
    const elbow = elbows[i]
    lanes.push({
      connection,
      from,
      launch: toBoard(frame, [
        { x: signX * from[along], y: signY * from[across] },
        { x: launchX + pitch + ends[i].shift, y: signY * from[across] },
        { x: launchX + pitch, y },
        entry,
      ]),
      carrier: toBoard(frame, carrier),
      landing: toBoard(frame, [
        ends[i],
        elbow,
        { x, y: elbow.y - elbow.x + x },
        exit,
      ]),
    })
  }
  return lanes
}
