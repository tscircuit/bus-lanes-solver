import type { OffsetRun } from "./extend-field-row"
import { distance, length } from "./geometry"
import { meanPoint } from "./route-site-row"
import { turnClearance } from "./turned-bus-runs"
import type { CornerRow } from "./corner-rows"
import type { Point } from "./types"

// Generate paths in the row's own frame. Forward goes through the drills,
// across follows the pin order, even when the connector faces away.
export function* foldedRuns({ bank, sites }: CornerRow): Generator<OffsetRun> {
  const { pins, width, pitch } = bank
  const along = sites[0].x === sites[1].x ? "x" : "y"
  const across = along === "x" ? "y" : "x"
  const start = meanPoint(sites)
  const target = meanPoint(pins.map((p) => p.from))
  const ahead = Math.sign(target[along] - start[along])
  const side = Math.sign(target[across] - start[across])
  if (!ahead || !side) return
  const point = (a: number, b: number): Point => {
    const p = { ...start }
    p[along] += ahead * a
    p[across] += side * b
    return p
  }
  const sign =
    Math.sign(sites[1][across] - sites[0][across]) *
    ahead *
    (along === "x" ? 1 : -1)
  const run = Math.round(Math.abs(target[along] - start[along]) / width) * width
  const rise =
    Math.round(Math.abs(target[across] - start[across]) / width) * width
  const radius = ((sites.length - 1) * pitch) / 2
  const tangent = turnClearance(bank)
  // Bound the number of candidate landing sites on very long boards.
  if (Math.max(run, rise) > 192 * pitch) return
  const frame = {
    point,
    start,
    sign,
    target,
    run,
    rise,
    pitch,
    width,
    lead: tangent + width,
  }
  yield* shiftedRuns(frame)
  yield* outsideRuns(frame, radius, tangent)
}

interface Frame {
  point: (forward: number, offset: number) => Point
  start: Point
  target: Point
  sign: number
  run: number
  rise: number
  pitch: number
  width: number
  lead: number
}

function* shifts({
  pitch,
  rise,
  lead,
  run,
}: Frame): Generator<{ shift: number; depth: number; offset: number }> {
  for (const shift of [pitch, 2 * pitch, 3 * pitch]) {
    for (const inset of [4, 6, 8, 10, 12]) {
      const depth = run - inset * pitch
      if (depth <= rise + 4 * lead) continue
      for (const slide of [0, 1, -1, 2, -2]) {
        const offset = rise + slide * pitch
        if (offset > shift) yield { shift, depth, offset }
      }
    }
  }
}

// Shift into a gap before making the longer translation to the connector.
function* shiftedRuns(frame: Frame): Generator<OffsetRun> {
  const { start, point, sign, target, lead, pitch } = frame
  for (const { depth, offset, shift } of shifts(frame)) {
    const end = point(depth, offset)
    for (
      let straight = 3 * lead;
      straight < depth - offset - lead;
      straight += pitch
    ) {
      const path = [
        start,
        point(lead, 0),
        point(lead + shift, shift),
        point(straight + shift, shift),
        point(straight + offset, offset),
        end,
      ]
      yield { path, sign, score: distance(end, target) + length(path) / 2 }
    }
  }
}

// Keep space on both sides of the two chamfers for the inner lane.
function* outsideChannels(
  { pitch, rise }: Frame,
  radius: number,
  tangent: number,
  bend: number,
): Generator<{ channel: number; away: number }> {
  for (const away of [2 * pitch, 3 * pitch, 4 * pitch]) {
    if (away <= bend + tangent) continue
    for (
      let channel = 2 * radius + 3 * pitch;
      channel < rise / 2;
      channel += pitch / 2
    ) {
      if (channel > 2 * bend + 2 * tangent) yield { channel, away }
    }
  }
}

function* outsideEnds(
  { run, rise, lead, pitch }: Frame,
  channel: number,
): Generator<{ endRun: number; endRise: number }> {
  for (const inset of [6, 8, 10, 12]) {
    const endRun = run - inset * pitch
    if (endRun <= rise - channel + lead) continue
    for (const tail of [2, 4, 6, 8, 10]) {
      const endRise = rise - tail * pitch
      if (endRise > channel + 2 * lead) yield { endRun, endRise }
    }
  }
}

// A tap facing a bank may leave on the far side and turn back over it.
function* outsideRuns(
  frame: Frame,
  radius: number,
  tangent: number,
): Generator<OffsetRun> {
  const { point, sign, start, target, pitch } = frame
  const bend = radius + frame.width
  for (const { channel, away } of outsideChannels(
    frame,
    radius,
    tangent,
    bend,
  )) {
    for (const { endRun, endRise } of outsideEnds(frame, channel)) {
      const end = point(endRun, endRise)
      for (const stub of [2, 4, 6]) {
        const before = endRun - (endRise - channel - stub * pitch)
        if (before < 0) continue
        const path = [
          start,
          point(bend - away, 0),
          point(-away, bend),
          point(-away, channel - bend),
          point(bend - away, channel),
          point(before, channel),
          point(endRun, endRise - stub * pitch),
          end,
        ]
        yield {
          path,
          sign: -sign,
          score: distance(end, target) + length(path) / 2,
        }
      }
    }
  }
}
