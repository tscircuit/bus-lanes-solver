import { CopperIndex } from "./copper-index"
import { distance, segmentDistance } from "./geometry"
import type { BusBank } from "./get-bus-bank"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import { bankViaClearance } from "./project-bus-bank"
import {
  getGridStep,
  wrappedGridStep,
  projectViaRows,
  type Pad,
  type RowFrame,
  type ViaRow,
  type ViaRowOffset,
} from "./project-via-rows"
import type { Point, SimpleRouteJson, Terminal } from "./types"
import { copperTooClose, VectorScene, type Copper } from "./vector-scene"

export interface BankContext {
  sharedLanding?: boolean
  slideLaunch?: boolean
  staggeredLanding?: boolean
  repacking?: boolean
  outside?: boolean
  input: SimpleRouteJson
  pins: BusBank["pins"]
  pitch: number
  width: number
  copper: Copper[]
}

function getPad(
  { terminal, owners }: { terminal: Terminal; owners: Set<string> },
  ctx: BankContext,
): Pad | undefined {
  const pad = ctx.input.obstacles.find(
    (o) =>
      o.layers.includes(terminal.layer) &&
      distance(o.center, terminal) < 1e-6 &&
      o.connectedTo.some((id) => owners.has(id)),
  )
  if (!pad || (pad.ccwRotationDegrees ?? 0) % 90 !== 0) return
  const { x, y } = terminal
  const viaMargin =
    (ctx.input.minViaPadDiameter ?? 0.6) / 2 + bankViaClearance(ctx.input)
  if (pad.width === pad.height) {
    // A header can leave in either direction. The drill still has to clear
    // the full land on both layers when we place the via.
    return {
      x,
      y,
      reach: Math.max(
        0,
        pad.width / 2 - ctx.width - bankViaClearance(ctx.input),
      ),
    }
  }
  const rotated = (pad.ccwRotationDegrees ?? 0) % 180 !== 0
  const horizontal = rotated ? pad.height > pad.width : pad.width > pad.height
  return {
    x,
    y,
    reach: Math.max(pad.width, pad.height) / 2 + viaMargin,
    axis: horizontal ? "x" : "y",
  }
}

export function* rowFrames(pads: Pad[], ctx: BankContext): Generator<RowFrame> {
  const { input, pitch, width } = ctx
  const tracePitch =
    width +
    (input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075)
  const viaMargin =
    (input.minViaPadDiameter ?? 0.6) / 2 + bankViaClearance(input)
  const span = (pads.length - 1) * pitch
  for (const along of ["x", "y"] as const) {
    const across = along === "x" ? "y" : "x"
    for (const [forward, order] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ]) {
      const local = pads.map((p) => {
        let axis: Pad["axis"]
        if (p.axis) axis = p.axis === along ? "x" : "y"
        return {
          x: p[along] * forward,
          y: p[across] * order,
          axis,
          reach: p.reach,
        }
      })
      yield {
        pads: local,
        along,
        forward,
        order,
        pitch,
        tracePitch,
        viaMargin,
        span,
      }
    }
  }
}

function approachesConflict(
  { first, second }: { first: Point[]; second: Point[] },
  frame: RowFrame,
): boolean {
  const { tracePitch, pitch } = frame
  const viaGap = (pitch + tracePitch) / 2
  for (let i = 1; i < first.length; i++) {
    const edge: [Point, Point] = [first[i - 1], first[i]]
    const via = second.at(-1)!
    if (segmentDistance(edge, [via, via]) < viaGap - 1e-8) return true
    for (let j = 1; j < second.length; j++) {
      if (segmentDistance(edge, [second[j - 1], second[j]]) < tracePitch - 1e-8)
        return true
    }
  }
  for (let j = 1; j < second.length; j++) {
    const via = first.at(-1)!
    if (segmentDistance([via, via], [second[j - 1], second[j]]) < viaGap - 1e-8)
      return true
  }
  return false
}

export function rowIsClear({
  row,
  frame,
  scenes,
  index,
}: {
  row: ViaRow
  frame: RowFrame
  scenes: VectorScene[]
  index: CopperIndex
}): boolean {
  const margin = frame.viaMargin
  for (const [i, path] of row.paths.entries()) {
    if (!scenes[i].pathVisible(path)) return false
    const site = path.at(-1)!
    const { x, y } = site
    if (
      index.some(
        {
          minX: x - margin,
          minY: y - margin,
          maxX: x + margin,
          maxY: y + margin,
        },
        (c) => copperTooClose(site, site, c, margin - 1e-8),
      )
    )
      return false
    for (let j = 0; j < i; j++) {
      if (approachesConflict({ first: path, second: row.paths[j] }, frame))
        return false
    }
  }
  return true
}

function* rowsForFrame(
  frame: RowFrame,
  offsets: ViaRowOffset[],
): Generator<ViaRow> {
  for (const offset of offsets) yield* projectViaRows(offset, frame)
}

export function rowPads(side: "from" | "to", ctx: BankContext): Pad[] {
  const { pins, input } = ctx
  const pads: Pad[] = []
  for (const pin of pins) {
    const owners = getConnectionCopperOwners({
      input,
      connection: pin.connection,
    })
    const pad = getPad({ terminal: pin[side], owners }, ctx)
    if (!pad) return []
    pads.push(pad)
  }
  return pads
}

export function getGridPitches(ctx: BankContext): Set<number> {
  const pitches = new Set<number>()
  for (const side of ["from", "to"] as const) {
    const pads = rowPads(side, ctx)
    const step = getGridStep(pads) ?? wrappedGridStep(pads)
    if (!step) continue
    const pitch = Math.hypot(step.x, step.y)
    if (pitch > ctx.pitch) pitches.add(pitch)
  }
  return pitches
}

export function* findViaRows(
  {
    side,
    extensions,
    shifts,
  }: { side: "from" | "to"; extensions: number[]; shifts: number[] },
  ctx: BankContext,
): Generator<void, ViaRow[]> {
  const { pins, input, copper, width } = ctx
  const index = new CopperIndex(copper)
  const pads = rowPads(side, ctx)
  if (!pads.length) return []
  const scenes = pins.map(
    (pin) => new VectorScene(input, pin.connection, width, copper),
  )
  const offsets = extensions.flatMap((extension) =>
    shifts.map((shift) => ({ extension, shift })),
  )
  // A neighboring pad can block the fan itself. If moving the via row
  // doesn't help, keep the tracks at channel pitch until they clear it.
  const channels = offsets
    .filter(({ extension, shift }) => shift === 0 && extension > 0)
    .map(({ extension }) => ({
      extension: 0,
      shift: 0,
      channelExtension: extension,
    }))
  for (const candidates of [offsets, channels]) {
    if (!candidates.length) continue
    const rows: ViaRow[] = []
    for (const frame of rowFrames(pads, ctx)) {
      yield
      for (const row of rowsForFrame(frame, candidates)) {
        if (
          rows.some(
            (r) =>
              r.heading === row.heading &&
              distance(r.center, row.center) < 1e-6,
          )
        )
          continue
        if (rowIsClear({ row, frame, scenes, index })) rows.push(row)
      }
    }
    if (rows.length) return rows.sort((a, b) => a.length - b.length)
  }
  return []
}
