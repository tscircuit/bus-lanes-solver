import { finishBanks } from "../route-field-banks"
import { signalWidth, type RepairedBusDogbones } from "../repair-bus-dogbones"
import type { Connection, ConnectionName } from "../types"
import type { PlacedBank, Point, Setup, SimpleRouteJson, Trace } from "./model"
import { padKey, type PadArray } from "./pad-array"

interface Frame {
  swap: boolean
  x: number
  y: number
  center: Point
}

interface Member {
  connection: Connection
  width: number
  reverse: boolean
}

type Members = ReadonlyMap<ConnectionName, Member>

// Reserve a full search cell per wire, then emit the requested widths.
// The field uses quarter pitches with a half-step for staggered rows.
function fieldStep(array: PadArray): number {
  return array.pitch / 8
}

export function fieldMembers({
  input,
  requests,
  array,
}: Setup & { array: PadArray }): Members | undefined {
  const step = fieldStep(array)
  if (input.minTraceWidth > step + 1e-9) return
  const areas = new Map(
    input.obstacles.map((p) => [padKey(p.center), p.width * p.height]),
  )
  const members = new Map<ConnectionName, Member>()
  for (const request of requests) {
    for (const connection of request.connections) {
      const width = signalWidth(request, connection)
      if (width > step + 1e-9 || width < input.minTraceWidth - 1e-9) return
      // Use the package end as the landing, independent of which terminal
      // came first. For other banks favor the smaller contact.
      const [a, b] = connection.pointsToConnect.map(padKey)
      const reverse =
        !array.pads.has(b) &&
        (array.pads.has(a) || (areas.get(a) ?? Infinity) < (areas.get(b) ?? 0))
      members.set(connection.name, { connection, width, reverse })
    }
  }
  if (members.size !== input.connections.length) return
  return members
}

// All orthogonal orientations share the same planner. Centering the local
// frame keeps the search grid attached to the board when it moves.
export function* fieldFrames(input: SimpleRouteJson): Generator<Frame> {
  const { minX, maxX, minY, maxY } = input.bounds
  const center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
  for (const swap of [false, true]) {
    for (const [x, y] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ])
      yield { swap, x, y, center }
  }
}

function local<T extends Point>(p: T, f: Frame): T {
  const x = p.x - f.center.x,
    y = p.y - f.center.y
  if (f.swap) return { ...p, x: f.x * y, y: f.y * x }
  return { ...p, x: f.x * x, y: f.y * y }
}

function board<T extends Point>(p: T, f: Frame): T {
  const x = p.x * f.x,
    y = p.y * f.y
  if (f.swap) return { ...p, x: y + f.center.x, y: x + f.center.y }
  return { ...p, x: x + f.center.x, y: y + f.center.y }
}

export function prepareField({
  input,
  requests,
  array,
  frame,
  members,
}: Setup & {
  array: PadArray
  frame: Frame
  members: Members
}): Setup & { array: PadArray } {
  const step = fieldStep(array)
  const pads: PadArray["pads"] = new Map()
  let x = Infinity,
    y = Infinity
  const obstacles = input.obstacles.map((pad) => {
    const p = { ...pad, center: local(pad.center, frame) }
    if (frame.swap) [p.width, p.height] = [pad.height, pad.width]
    if (p.ccwRotationDegrees && (frame.x !== frame.y) !== frame.swap)
      p.ccwRotationDegrees *= -1
    if (array.pads.get(padKey(pad.center)) === pad) {
      pads.set(padKey(p.center), p)
      x = Math.min(x, p.center.x)
      y = Math.min(y, p.center.y)
    }
    return p
  })
  const { minX, minY } = input.bounds
  const edge = local({ x: minX, y: minY }, frame)
  const bounds = {
    minX: -Math.abs(edge.x),
    minY: -Math.abs(edge.y),
    maxX: Math.abs(edge.x),
    maxY: Math.abs(edge.y),
  }
  const connections = input.connections.map((c) => {
    const pointsToConnect = c.pointsToConnect.map((p) => local(p, frame))
    if (members.get(c.name)!.reverse) pointsToConnect.reverse()
    return { ...c, pointsToConnect }
  })
  const byName = new Map(connections.map((c) => [c.name, c]))
  const buses = input.buses!.map((bus) => ({ ...bus, traceWidth: step }))
  const base = {
    ...input,
    connections,
    buses,
    obstacles,
    bounds,
    minTraceWidth: step,
    outline: input.outline?.map((p) => local(p, frame)),
  }
  const banks = requests.map((r) => ({
    ...base,
    buses: [{ ...r.buses![0], traceWidth: step }],
    connections: r.connections.map((c) => byName.get(c.name)!),
  }))
  const shape = { ...array, pads, x, y }
  if (frame.swap) [shape.width, shape.height] = [array.height, array.width]
  return { input: base, requests: banks, array: shape }
}

function restoreTrace({
  trace,
  frame,
  width,
}: {
  trace: Trace
  frame: Frame
  width: number
}): Trace {
  return {
    ...trace,
    route: trace.route.map((p) => {
      const point = board(p, frame)
      if (point.route_type === "wire") point.width = width
      return point
    }),
  }
}

// Validate the final copper in the caller's coordinates, including both
// surface escapes. Only the carrier follows the declared endpoint order.
export function restoreField({
  input,
  frame,
  placed,
  members,
}: {
  input: SimpleRouteJson
  frame: Frame
  placed: PlacedBank[]
  members: Members
}): RepairedBusDogbones | undefined {
  const carriers = placed.flatMap(({ plan }) => plan.traces)
  if (carriers.length !== members.size) return
  const remaining = new Map(members)
  const connections: Connection[] = []
  const traces: Trace[] = []
  for (const trace of carriers) {
    const name = trace.connection_name
    if (!name) return
    const member = remaining.get(name)
    if (!member) return
    remaining.delete(name)
    const carrier = restoreTrace({ trace, frame, width: member.width })
    if (member.reverse) carrier.route.reverse()
    const start = carrier.route[0],
      end = carrier.route.at(-1)
    if (start?.route_type !== "wire" || end?.route_type !== "wire") return
    connections.push({ ...member.connection, pointsToConnect: [start, end] })
    traces.push(carrier)
  }
  const escapes: Trace[] = []
  for (const trace of placed.flatMap(({ plan }) => plan.escapes)) {
    const member = members.get(trace.connection_name!)
    if (!member) return
    escapes.push(restoreTrace({ trace, frame, width: member.width }))
  }
  return finishBanks(input, [
    { input: { ...input, connections, traces: escapes }, traces, escapes },
  ])
}
