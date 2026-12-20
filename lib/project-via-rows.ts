import { distance, length, simplify } from "./geometry"
import type { Point } from "./types"

// Local +X runs toward the via row. Local +Y follows the pin order.
// All distances, including the pitch on diagonal sections, are in mm.
export interface Pad extends Point {
  reach: number
  axis?: "x" | "y"
}
export interface RowFrame {
  along: "x" | "y"
  forward: number
  order: number
  pads: Pad[]
  pitch: number
  tracePitch: number
  viaMargin: number
  span: number
}
export interface ViaRow {
  paths: Point[][]
  center: Point
  wrapsRow?: boolean
  heading: number
  length: number
  straight: boolean
}

function boardPoint(
  { along, forward, order }: RowFrame,
  { x, y }: Point,
): Point {
  if (along === "x") return { x: forward * x, y: order * y }
  return { x: order * y, y: forward * x }
}

function viaRow(
  {
    paths,
    extension,
    straight = false,
  }: { paths: Point[][]; extension?: number; straight?: boolean },
  frame: RowFrame,
): ViaRow {
  // A dogbone already ends on its via. Other approaches need a straight
  // run to the common via row after the last bend.
  let x = Math.max(...paths.map((path) => path.at(-1)!.x))
  if (extension !== undefined) {
    x += frame.pitch
    x += extension
  }
  const y = paths[0].at(-1)!.y + frame.span / 2
  const approaches = paths.map((path) =>
    simplify(
      [...path, { x, y: path.at(-1)!.y }].map((p) => boardPoint(frame, p)),
    ),
  )
  // Eighth turns counterclockwise from +X, with increasing lanes on the left.
  let heading = frame.along === "x" ? 0 : 6
  if (frame.order < 0) heading = (heading + 4) % 8
  return {
    paths: approaches,
    center: boardPoint(frame, { x, y }),
    heading,
    straight,
    length: approaches.reduce((sum, path) => sum + length(path), 0),
  }
}

function converge(
  {
    paths,
    firstY,
    run,
    extension,
  }: {
    paths: Point[][]
    firstY: number
    run: number
    extension: number
  },
  frame: RowFrame,
): ViaRow {
  const targets = paths.map((_, i) => firstY + i * frame.pitch)
  const shifts = paths.map((path, i) => Math.abs(path.at(-1)!.y - targets[i]))
  // A wide fan can already extend past the end of the channel. Start
  // each diagonal after its previous bend so no lane doubles back.
  const x = Math.max(
    ...paths.map((path, i) => Math.max(run, path.at(-1)!.x) + shifts[i]),
  )
  const fan = paths.map((path, i) => [
    ...path,
    { x: x - shifts[i], y: path.at(-1)!.y },
    { x, y: targets[i] },
  ])
  return viaRow({ paths: fan, extension }, frame)
}

// Spread a connector to the ball pitch with the smallest possible maximum
// offset. A drill can land at the end of the diagonal if it clears every pad.
export function compactFan(frame: RowFrame): ViaRow {
  const { pads, pitch, span, viaMargin } = frame
  const centers = pads.map((p, i) => p.y - i * pitch + span / 2)
  const center = (Math.min(...centers) + Math.max(...centers)) / 2
  return straightRow(
    { center },
    { ...frame, pads: pads.map((p) => ({ ...p, reach: p.reach - viaMargin })) },
  )
}

function straightRow(
  { center, extension }: { center: number; extension?: number },
  frame: RowFrame,
): ViaRow {
  const { pads, pitch, span } = frame
  const firstY = center - span / 2
  const x = Math.max(
    ...pads.map((p, i) => p.x + p.reach + Math.abs(p.y - firstY - i * pitch)),
  )
  const paths = pads.map(({ x: start, y }, i) => {
    const target = firstY + i * pitch
    return [
      { x: start, y },
      { x: x - Math.abs(y - target), y },
      { x, y: target },
    ]
  })
  return viaRow({ paths, extension, straight: true }, frame)
}

// A wide header may not have room for a full diagonal fan before the
// first obstruction. Nest the bends one pitch apart, inside out.
function foldedHeader(
  { center, extension }: { center: number; extension: number },
  frame: RowFrame,
): ViaRow | undefined {
  const { pads, pitch } = frame
  const middle = (pads.length - 1) / 2
  const paths: Point[][] = []
  for (const [i, pad] of pads.entries()) {
    if (Math.abs(pad.x - pads[0].x) > 1e-6) return
    const target = center + (i - middle) * pitch
    const shift = target - pad.y
    if (Math.abs(shift) < 1e-6) {
      paths.push([pad])
      continue
    }
    const direction = Math.sign(middle - i)
    if (direction * shift <= 0) return
    // For a short shift the two 45° bends meet in one diagonal.
    const jog = Math.min(pitch, Math.abs(shift) / 2)
    const x = pad.x + pad.reach + (Math.ceil(Math.abs(i - middle)) - 1) * pitch
    paths.push([
      pad,
      { x, y: pad.y },
      { x: x + jog, y: pad.y + direction * jog },
      { x: x + jog, y: target - direction * jog },
      { x: x + 2 * jog, y: target },
    ])
  }
  return viaRow({ paths, extension }, frame)
}

// A common diagonal turns a row or joins two adjacent package faces.
// Parallel 45-degree lines require sqrt(2) times the normal pitch.
function bentRow(
  { sign, extension }: { sign: number; extension: number },
  frame: RowFrame,
): ViaRow | undefined {
  const { pads, pitch } = frame
  const step = sign * pitch * Math.SQRT2
  let high = Infinity,
    low = -Infinity
  for (const [i, p] of pads.entries()) {
    const intercept = p.x - sign * p.y + step * i
    if (p.axis === "x") low = Math.max(low, intercept + p.reach)
    else high = Math.min(high, intercept - p.reach)
  }
  if (low > high || !Number.isFinite(high)) return
  const bends = pads.map(({ x, y, axis }, i) => {
    if (axis === "x") return { x: high - i * step + sign * y, y }
    return { x, y: sign * (x - high + i * step) }
  })
  const firstY =
    sign *
    (Math.max(...bends.map(({ y }, i) => sign * (y - i * pitch))) + pitch)
  const paths = pads.map(({ x, y }, i) => [
    { x, y },
    bends[i],
    { x: high - i * step + sign * (firstY + i * pitch), y: firstY + i * pitch },
  ])
  return viaRow({ paths, extension }, frame)
}

// Leave an opposing pair of rows through their center, opening up to
// drill pitch only after the last pad. If the channel is too narrow,
// the outermost pins can leave around the back of the header.
function acrossRows(
  {
    gap,
    center,
    outer,
    extension,
    channelExtension,
  }: {
    gap: number
    center: number
    outer: number
    extension: number
    channelExtension: number
  },
  frame: RowFrame,
): ViaRow | undefined {
  const { pads, span, pitch, viaMargin, tracePitch } = frame
  const middle = (pads.length - 1) / 2
  const paths: Point[][] = []
  for (const [i, p] of pads.entries()) {
    const edge = Math.min(i, pads.length - 1 - i)
    let target = center + (i - middle) * gap
    if (edge < outer)
      target =
        p.y + Math.sign(p.y - center) * (p.reach + viaMargin * 2 + edge * pitch)
    const room = Math.abs(p.y - target) - p.reach + tracePitch / 2
    if (room < tracePitch / 2) return
    const jog = Math.min(pitch - tracePitch / 4, room)
    paths.push([
      { x: p.x, y: p.y },
      { x: p.x, y: target - Math.sign(target - p.y) * jog },
      { x: p.x + jog, y: target },
    ])
  }
  const end = Math.max(...pads.map((p) => p.x + p.reach))
  const run =
    end +
    channelExtension +
    (pads[0].axis ? tracePitch / 2 : viaMargin * 2 + tracePitch)
  return converge({ paths, firstY: center - span / 2, run, extension }, frame)
}

// A turn in the space between packages can use trace pitch before
// spreading to the wider pitch of the via row.
export function channelRow(
  {
    sign,
    gap,
    extension,
    run,
  }: { sign: number; gap: number; extension: number; run: number },
  frame: RowFrame,
): ViaRow {
  const { pads, pitch, viaMargin } = frame
  const firstY =
    sign *
    Math.max(
      ...pads.map((p, i) => sign * (p.y - i * gap) + p.reach + viaMargin),
    )
  const paths = pads.map(({ x, y }, i) => [
    { x, y },
    { x, y: firstY + i * gap - sign * viaMargin },
    { x: x + viaMargin, y: firstY + i * gap },
  ])
  const shift = sign === 1 ? 0 : (pads.length - 1) * (gap - pitch)
  return converge({ paths, firstY: firstY + shift, run, extension }, frame)
}

function* aroundCorner(
  { sign, extension }: { sign: number; extension: number },
  frame: RowFrame,
): Generator<ViaRow> {
  const { pads, pitch, span, viaMargin, tracePitch } = frame
  // A pin on the back of the package must also turn around the rear
  // corner. Only the front pins can run straight to the via row.
  const frontX = Math.max(...pads.filter((p) => p.axis === "x").map((p) => p.x))
  const onFront = (p: Pad): boolean =>
    p.axis === "x" && Math.abs(p.x - frontX) < 1e-6
  const first = pads.findIndex(onFront)
  const last = pads.findLastIndex(onFront)
  if (first < 0 || !pads.slice(first, last + 1).every(onFront)) return
  const firstSide = pads.findIndex((p) => p.axis === "y")
  const lastSide = pads.findLastIndex((p) => p.axis === "y")
  const paths = pads.map(({ x, y, axis, reach }, i) => {
    if (i >= first && i <= last) return [{ x, y }]
    const end = i < first ? first : pads.length
    let depth = end - i - 1
    let direction = -sign
    // When the bus wraps both corners, the far side turns the other
    // way. Start counting again at the pin closest to that corner.
    if (first > 0 && i > last) {
      depth = i - last - 1
      direction = sign
    }
    if (axis === "x") {
      const side = i < first ? firstSide : lastSide
      const corner = pads[side]
      // Each pin farther from the side takes the next outside track.
      const rearIndex = Math.abs(i - side) - 1
      const turnX = x - reach - rearIndex * pitch
      const target = corner.y + direction * (corner.reach + depth * pitch)
      return [
        { x, y },
        { x: turnX + viaMargin, y },
        { x: turnX, y: y + direction * viaMargin },
        { x: turnX, y: target - direction * viaMargin },
        { x: turnX + viaMargin, y: target },
      ]
    }
    const target = y + direction * (reach + depth * pitch)
    return [
      { x, y },
      { x, y: target - direction * viaMargin },
      { x: x + viaMargin, y: target },
    ]
  })
  const slots = paths.map((path) => path.at(-1)!.y)
  if (slots.some((y, i) => i > 0 && y - slots[i - 1] < pitch - 1e-8)) return
  const run = Math.max(...pads.map((p) => p.x + p.reach)) + tracePitch / 2
  const left = slots[0],
    right = slots.at(-1)! - span
  for (const firstY of [(left + right) / 2, left, right]) {
    yield converge({ paths, firstY, run, extension }, frame)
  }
}

function* insideCorner(extension: number, frame: RowFrame): Generator<ViaRow> {
  const { pads, pitch } = frame
  const offsets = pads.map((p, i) => p.y - i * pitch)
  const left = Math.min(...offsets),
    right = Math.max(...offsets)
  for (const firstY of [left - pitch, right + pitch, (left + right) / 2]) {
    const paths: Point[][] = []
    for (const [i, { x, y, axis, reach }] of pads.entries()) {
      const target = firstY + pitch * i
      const delta = Math.abs(y - target)
      if (axis === "x") {
        paths.push([
          { x, y },
          { x: x + reach, y },
          { x: x + reach + delta, y: target },
        ])
        continue
      }
      const jog = Math.min(pitch, delta - reach)
      if (jog < frame.tracePitch / 2) break
      paths.push([
        { x, y },
        { x, y: target - Math.sign(target - y) * jog },
        { x: x + jog, y: target },
      ])
    }
    if (paths.length === pads.length) yield viaRow({ paths, extension }, frame)
  }
}

/** Square pads on one uniformly spaced row, in board or row coordinates. */
export function getGridStep(pads: Pad[]): Point | undefined {
  if (pads.length < 2 || pads.some((pad) => pad.axis)) return
  const [first, second] = pads
  const x = second.x - first.x
  const y = second.y - first.y
  if (Math.abs(x) > 1e-6 && Math.abs(y) > 1e-6) return
  for (const [i, pad] of pads.entries()) {
    const expected = { x: first.x + i * x, y: first.y + i * y }
    if (distance(pad, expected) > 1e-6) return
  }
  return { x, y }
}

// The first pad can be the last ball on the preceding row. Approach its
// via through the channel between rows so the remaining dogbones stay ordered.
export function wrappedGridStep(pads: Pad[]): Point | undefined {
  if (pads.length < 3 || pads[0].axis) return
  const step = getGridStep(pads.slice(1))
  if (!step) return
  const [first, second] = pads
  const pitch = Math.hypot(step.x, step.y)
  if (!pitch) return
  const rowGap = step.x ? first.y - second.y : first.x - second.x
  if (Math.abs(Math.abs(rowGap) - pitch) > 1e-6) return
  return step
}

function* wrappedGrid(frame: RowFrame): Generator<ViaRow> {
  const { pads, pitch } = frame
  const step = wrappedGridStep(pads)
  if (!step || Math.abs(step.y - pitch) > 1e-6) return
  const [first, second] = pads
  if (second.x < first.x || first.y <= second.y) return
  const half = pitch / 2
  const y = second.y - half
  const x = first.x + half
  const corner = frame.tracePitch / 2
  const lead = [
    first,
    { x, y: first.y - half },
    { x, y: y + corner },
    { x: x + corner, y },
    { x: x + pitch, y },
  ]
  const paths = pads.slice(1).map((p) => [p, { x: p.x + half, y: p.y + half }])
  paths.unshift(lead)
  yield { ...viaRow({ paths, straight: true }, frame), wrapsRow: true }
}

// Two balls on the next row can leave in opposite channels. Turn the
// preceding row around the outside of the package instead of running
// the two crossovers through the drill sites of every intervening ball.
function foldedGrid(frame: RowFrame): ViaRow | undefined {
  const { pads, pitch, tracePitch } = frame
  if (pads.length < 4) return
  const front = pads.slice(0, -2)
  const [first, second] = pads.slice(-2)
  const step = getGridStep(front)
  const next = getGridStep([first, second])
  if (!step || !next || distance(step, next) > 1e-6) return
  const spacing = -step.y
  if (spacing <= pitch || first.y <= front[0].y) return
  if (Math.abs(front[0].x - first.x - spacing) > 1e-6) return

  const half = spacing / 2
  const viaX = front[0].x + half
  const viaY = first.y + half
  const paths: Point[][] = front.map((pad, index) => {
    const lane = viaY + index * pitch
    const exit = pad.y + half
    // Clear the outer pad row and leave room for its escape drills.
    const turn = pad.x + 2 * spacing + index * tracePitch
    return [
      pad,
      { x: pad.x + half, y: exit },
      { x: turn, y: exit },
      { x: turn + tracePitch, y: exit + tracePitch },
      { x: turn + tracePitch, y: lane - tracePitch },
      { x: turn, y: lane },
      { x: viaX, y: lane },
    ]
  })
  for (const pad of [first, second]) {
    const turn = pad === first ? pad.x + half : pad.x - half
    const lane = viaY + paths.length * pitch
    paths.push([
      pad,
      { x: turn, y: pad.y + half },
      { x: turn, y: lane - tracePitch },
      { x: turn + tracePitch, y: lane },
      { x: viaX, y: lane },
    ])
  }
  return viaRow({ paths }, frame)
}

// Leave a ball row through the gaps between adjacent pads and turn
// toward a common via column beside the package. The inner track exits
// directly. Each preceding track wraps around it one pad pitch farther out.
function sideGridRow(frame: RowFrame, extension: number): ViaRow | undefined {
  const { pads, pitch, tracePitch } = frame
  const step = getGridStep(pads)
  if (!step || step.x <= pitch + 1e-6) return
  const half = step.x / 2
  const edge = pads.at(-1)!.x + half
  const channel = pads[0].y - half
  const bevel = tracePitch / 2
  const paths: Point[][] = pads.map((pad, index) => {
    const depth = pads.length - 1 - index
    const exit = { x: pad.x + half, y: channel }
    if (!depth) return [pad, exit]
    const turn = edge + depth * pitch
    const y = channel - depth * step.x - pitch
    const endY = channel - depth * pitch
    return [
      pad,
      exit,
      { x: exit.x, y: y + bevel },
      { x: exit.x + bevel, y },
      { x: turn, y },
      { x: turn + (endY - y), y: endY },
    ]
  })
  return viaRow({ paths, extension }, frame)
}

// In this frame +Y follows the lane order. A half-pitch diagonal
// ends in the gap between four pads on a square grid.
function* gridDogbones(frame: RowFrame): Generator<ViaRow> {
  const { pads, pitch } = frame
  const step = getGridStep(pads)
  if (!step || Math.abs(step.y - pitch) > 1e-6) return
  const half = pitch / 2
  for (const offset of [-half, half]) {
    const paths = pads.map(({ x, y }) => [
      { x, y },
      { x: x + half, y: y + offset },
    ])
    yield viaRow({ paths, straight: true }, frame)
  }
}

function* foldedFans(center: number, frame: RowFrame): Generator<ViaRow> {
  // A folded row may need to keep channel pitch until the last unused
  // pad, then flare out just before the via row.
  const { pitch, tracePitch } = frame
  if (pitch <= 2 * tracePitch) return
  for (let run = pitch / 2; run <= pitch + 1e-6; run += tracePitch / 2) {
    const fan = acrossRows(
      {
        gap: tracePitch,
        center,
        outer: 0,
        channelExtension: run,
        extension: -pitch / 2,
      },
      frame,
    )
    if (fan) yield fan
  }
}

export interface ViaRowOffset {
  shift: number
  extension: number
  channelExtension?: number
}

export function* projectViaRows(
  { extension, shift, channelExtension = 0 }: ViaRowOffset,
  frame: RowFrame,
): Generator<ViaRow> {
  const { pads, pitch, tracePitch } = frame
  const slots = pads.map((p) => p.y)
  const center = (Math.max(...slots) + Math.min(...slots)) / 2
  if (!channelExtension && pads.every((p) => p.axis !== "y"))
    yield straightRow({ center: center + shift, extension }, frame)
  const header = pads.every((p) => !p.axis)
  if (header && !channelExtension) {
    if (!extension && !shift) {
      yield* gridDogbones(frame)
      yield* wrappedGrid(frame)
      const fold = foldedGrid(frame)
      if (fold) yield fold
    }
    if (!shift) {
      const side = sideGridRow(frame, extension)
      if (side) yield side
    }
    const row = foldedHeader({ center: center + shift, extension }, frame)
    if (row) yield row
  }
  if (shift) return
  const across = pads.every((p) => p.axis === "y")
  const corner = !across && pads.some((p) => p.axis === "y")
  const gaps = [
    tracePitch,
    (3 * tracePitch + pitch) / 4,
    (tracePitch + pitch) / 2,
    pitch,
  ]
  if (across && !extension && !channelExtension)
    yield* foldedFans(center, frame)
  if (across || header) {
    for (const gap of gaps) {
      const row = acrossRows(
        { gap, center, outer: 0, extension, channelExtension },
        frame,
      )
      if (row) yield row
    }
    if (header && new Set(slots).size === 2) {
      const split = acrossRows(
        { gap: tracePitch, center, outer: 1, extension, channelExtension },
        frame,
      )
      if (split) yield split
    }
  }
  if (channelExtension) return
  if (corner) yield* insideCorner(extension, frame)
  for (const sign of [-1, 1]) {
    if (across) {
      const run = Math.max(...pads.map((p) => p.x)) + frame.span + 4 * pitch
      for (const gap of gaps)
        yield channelRow({ sign, gap, extension, run }, frame)
    }
    if (corner) yield* aroundCorner({ sign, extension }, frame)
    const bent = bentRow({ sign, extension }, frame)
    if (bent) yield bent
  }
}
