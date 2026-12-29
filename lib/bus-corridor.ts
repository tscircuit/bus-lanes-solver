import type { Point } from "./types"
import type { ViaRow } from "./project-via-rows"

export interface Corridor {
  launch: ViaRow
  landing: ViaRow
  path: Point[]
  sign: number
}

const directions = Array.from({ length: 8 }, (_, i) => ({
  x: Math.cos((i * Math.PI) / 4),
  y: Math.sin((i * Math.PI) / 4),
}))

export function advance(
  p: Point,
  { heading, run }: { heading: number; run: number },
): Point {
  const d = directions[heading]
  return { x: p.x + run * d.x, y: p.y + run * d.y }
}
function cross(a: Point, b: Point): number {
  return a.x * b.y - a.y * b.x
}

function* turns(start: number, end: number): Generator<number[]> {
  for (const turn of [-1, 1]) {
    const count = (8 + turn * (end - start)) % 8
    if (count > 0 && count <= 4) yield Array(count).fill(turn)
    if (count === 0) {
      yield [turn, -turn]
      yield [turn, turn, -turn, -turn]
      yield [turn, -turn, -turn, turn]
    }
    if (count === 2) {
      yield [-turn, turn, turn, turn]
      yield [turn, turn, turn, -turn]
    }
  }
}

interface Bend {
  heading: number
  run: number
}

// Reserve the inside lane's tangent length on both sides of every bend.
// Neighboring opposite turns cancel their offset along the shared leg.
function minimumRuns({
  start,
  turns,
  pitch,
  radius,
}: {
  start: number
  turns: number[]
  pitch: number
  radius: number
}): Bend[] {
  let heading = start
  const tangent = radius * (Math.SQRT2 - 1)
  return [0, ...turns].map((turn, i) => {
    heading = (heading + turn + 8) % 8
    return { heading, run: pitch + tangent * Math.abs(turn + (turns[i] ?? 0)) }
  })
}

function* joinLegs({
  start,
  end,
  legs,
}: {
  start: Point
  end: Point
  legs: Bend[]
}): Generator<Point[]> {
  const tip = legs.reduce(advance, start)
  const delta = { x: end.x - tip.x, y: end.y - tip.y }
  // In two dimensions two nonparallel legs absorb any residual displacement.
  for (let i = 0; i < legs.length; i++) {
    const u = directions[legs[i].heading]
    for (let j = i + 1; j < legs.length; j++) {
      const v = directions[legs[j].heading]
      const determinant = cross(u, v)
      if (Math.abs(determinant) < 1e-8) continue
      const first = cross(delta, v) / determinant
      const second = cross(u, delta) / determinant
      if (first < 0 || second < 0) continue
      const path = [start]
      for (const [index, { heading, run }] of legs.entries()) {
        let distance = run
        if (index === i) distance += first
        if (index === j) distance += second
        path.push(advance(path.at(-1)!, { heading, run: distance }))
      }
      yield path
    }
  }
}

function* corridorLegs({
  start,
  end,
  pitch,
  radius,
  wrapsRow,
  allowReturn,
}: {
  start: number
  end: number
  pitch: number
  radius: number
  wrapsRow?: boolean
  allowReturn?: boolean
}): Generator<Bend[]> {
  const stub = pitch / 8
  // Shift half a pitch into the channel before a wrapped via row.
  if (start === end && wrapsRow) {
    for (const turn of [-1, 1]) {
      const legs = minimumRuns({
        start,
        turns: [turn, -turn, turn, -turn],
        pitch: stub,
        radius,
      })
      legs[3].run = pitch / Math.SQRT2
      yield legs
    }
  }
  for (const sequence of turns(start, end))
    yield minimumRuns({ start, turns: sequence, pitch, radius })

  // A perpendicular bank can turn 270° around the package instead of
  // crossing its center. Separate the parallel legs by one pitch.
  const delta = (end - start + 8) % 8
  if (!allowReturn || (delta !== 2 && delta !== 6)) return
  const turnsAroundGrid = Array(6).fill(delta === 2 ? -1 : 1)
  const legs = minimumRuns({
    start,
    turns: turnsAroundGrid,
    pitch: stub,
    radius,
  })
  legs[2].run += pitch - 2 * stub
  yield legs
}

export function* directCorridors({
  launch,
  landing,
  pitch,
  radius,
  allowReturn,
}: {
  launch: ViaRow
  landing: ViaRow
  pitch: number
  radius: number
  allowReturn?: boolean
}): Generator<Corridor> {
  for (const reverse of [0, 4]) {
    const start = (launch.heading + reverse) % 8,
      end = (landing.heading + reverse) % 8
    if (start === end) {
      const delta = {
        x: landing.center.x - launch.center.x,
        y: landing.center.y - launch.center.y,
      }
      const forward = directions[start]
      if (
        Math.abs(cross(delta, forward)) < 1e-8 &&
        delta.x * forward.x + delta.y * forward.y >= pitch
      )
        yield {
          path: [launch.center, landing.center],
          launch,
          landing,
          sign: reverse ? -1 : 1,
        }
    }
    for (const legs of corridorLegs({
      start,
      end,
      pitch,
      radius,
      wrapsRow: landing.wrapsRow,
      allowReturn,
    })) {
      for (const path of joinLegs({
        start: launch.center,
        end: landing.center,
        legs,
      })) {
        yield { path, launch, landing, sign: reverse ? -1 : 1 }
      }
    }
  }
}

export function* joinViaRow({
  point,
  heading,
  end,
  arrival,
  minimum,
}: {
  point: Point
  heading: number
  end: Point
  arrival: number
  minimum: number
}): Generator<Point[]> {
  const delta = { x: end.x - point.x, y: end.y - point.y }
  const direction = directions[heading],
    last = directions[arrival]
  const turn = (arrival - heading + 8) % 8
  const forward = delta.x * direction.x + delta.y * direction.y
  if (turn === 0) {
    const offset = Math.abs(cross(direction, delta))
    const run = (forward - offset) / 2
    if (run < minimum) return
    if (offset < 1e-8) yield [point, end]
    else if (offset >= minimum)
      yield [
        point,
        advance(point, { heading, run }),
        advance(end, { heading, run: -run }),
        end,
      ]
    return
  }
  if (turn === 1 || turn === 7) {
    const run = cross(delta, last) / cross(direction, last)
    const tail = cross(direction, delta) / cross(direction, last)
    if (run >= minimum && tail >= minimum)
      yield [point, advance(point, { heading, run }), end]
    return
  }
  if (turn !== 2 && turn !== 6) return
  const tail = delta.x * last.x + delta.y * last.y
  const diagonal = Math.min(forward, tail) - minimum
  if (diagonal >= minimum)
    yield [
      point,
      advance(point, { heading, run: forward - diagonal }),
      advance(end, { heading: arrival, run: diagonal - tail }),
      end,
    ]
}
