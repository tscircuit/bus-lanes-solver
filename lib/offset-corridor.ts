import { advance, joinViaRow } from "./bus-corridor"
import { offsetPath } from "./coupled-pair-routing"
import { distance, simplify } from "./geometry"
import { MinHeap } from "./min-heap"
import type { ViaRow } from "./project-via-rows"
import type { BankContext } from "./find-via-rows"
import type { Point } from "./types"
import { VectorScene } from "./vector-scene"

interface Turn {
  point: Point
  heading: number
  turn: number
  cost: number
  path: Point[]
  sign: number
  f: number
}

export function* offsetCorridor({
  bank,
  launch,
  landing,
  unit,
  limit = 1500,
}: {
  bank: BankContext
  launch: ViaRow
  landing: ViaRow
  unit: number
  limit?: number
}): Generator<Point[][] | undefined> {
  const { input, pins, width, pitch, copper } = bank
  const scene = new VectorScene(
    input,
    { name: "", pointsToConnect: [{ ...pins[0].from, layer: "bottom" }] },
    width,
    copper,
  )
  const offsets = pins.map((_, i) => pitch * (i - (pins.length - 1) / 2))
  const tangent = Math.abs(offsets[0]) * (Math.SQRT2 - 1)
  const queue = new MinHeap<Turn>()
  const target = landing.center
  const seen = new Set<string>()
  for (const sign of [1, -1]) {
    const heading = (launch.heading + (sign > 0 ? 0 : 4)) % 8
    queue.push({
      point: launch.center,
      turn: 0,
      path: [launch.center],
      cost: 0,
      heading,
      sign,
      f: 0,
    })
  }
  for (let i = 0; queue.length && i < limit; ) {
    const { path, point, heading, sign, cost, turn } = queue.pop()
    const key = [
      Math.round(point.x / unit),
      Math.round(point.y / unit),
      heading,
      turn,
      sign,
    ].join("/")
    if (seen.has(key)) continue
    seen.add(key)
    if (++i % 40 === 0) yield
    const arrival = (landing.heading + (sign > 0 ? 0 : 4)) % 8
    const ux = Math.cos((heading * Math.PI) / 4),
      uy = Math.sin((heading * Math.PI) / 4)
    const end = target
    for (const tail of joinViaRow({
      point,
      heading,
      end,
      arrival,
      minimum: tangent + width / 2,
    })) {
      const spine = simplify([...path.slice(0, -1), ...tail])
      const lanes = offsets.map((d) => offsetPath(spine, sign * d))
      if (
        lanes.every(
          (p) =>
            p.every(
              (q, i) =>
                !i ||
                (q.x - p[i - 1].x) * (spine[i].x - spine[i - 1].x) +
                  (q.y - p[i - 1].y) * (spine[i].y - spine[i - 1].y) >
                  1e-7,
            ) && scene.pathVisible(p),
        )
      )
        yield lanes
    }
    const start = offsets.map((d) => ({
      x: point.x + sign * d * (turn * ux * (Math.SQRT2 - 1) - uy),
      y: point.y + sign * d * (turn * uy * (Math.SQRT2 - 1) + ux),
    }))
    for (const next of [-1, 1]) {
      const base = Math.abs(turn + next) * tangent + width / 2
      for (
        let run = base;
        run <= distance(point, end) + pitch * pins.length;
        run += unit
      ) {
        const q = advance(point, { heading, run })
        let clear = true
        for (let j = 0; j < pins.length; j++) {
          const d = sign * offsets[j],
            w = -d * next * (Math.SQRT2 - 1)
          if (
            !scene.visible(start[j], {
              x: q.x + w * ux - d * uy,
              y: q.y + w * uy + d * ux,
            })
          ) {
            clear = false
            break
          }
        }
        if (!clear) break
        const accumulated = cost + run + unit * 3
        const deltaX = Math.abs(end.x - q.x),
          deltaY = Math.abs(end.y - q.y)
        const f =
          accumulated +
          Math.max(deltaX, deltaY) +
          (Math.SQRT2 - 1) * Math.min(deltaX, deltaY)
        queue.push({
          point: q,
          path: [...path, q],
          heading: (heading + next + 8) % 8,
          turn: next,
          sign,
          cost: accumulated,
          f,
        })
      }
    }
  }
}

import { viaRow } from "./relocate-bus-row"
import { wireBank, withCopper } from "./reconnect-bank"
import { packageBank } from "./route-bus-bank"
import type { PlacedBank } from "./nearby-banks"

export function* linkOffsets({
  bank,
  placed,
  launch,
  landing,
  unit,
  reverse = true,
  reserved = [],
}: {
  bank: BankContext
  placed: PlacedBank[]
  launch: Point[][]
  landing: Point[][]
  unit: number
  reverse?: boolean
  reserved?: Point[]
}): Generator<void, boolean> {
  const input = withCopper(bank.input, placed)
  const ctx = packageBank(input)
  if (!ctx) return false
  ctx.copper.push(
    ...reserved.map((p) => ({
      a: p,
      b: p,
      layer: "bottom",
      radius: input.minViaPadDiameter! / 2,
      owners: [],
    })),
  )
  ctx.pitch = distance(launch[0].at(-1)!, launch[1].at(-1)!)
  const first = viaRow(launch),
    last = viaRow(landing)
  for (const paths of offsetCorridor({
    bank: ctx,
    launch: reverse ? last : first,
    landing: reverse ? first : last,
    unit,
  })) {
    if (!paths) {
      yield
      continue
    }
    if (reverse) for (const path of paths) path.reverse()
    const plan = wireBank({ bank, input, paths, launch, landing })
    if (!plan) continue
    placed.push({ request: bank.input, plan })
    return true
  }
  return false
}
