export type Position = number
// Use a signed 16-bit offset for each half-pitch axis. The perimeter
// can extend beyond the last pad in either orientation.
export const stride = 2 ** 16
export const uv = (p: Position): [number, number] => {
  const y = Math.round(p / stride)
  return [p - y * stride, y]
}
export const toP = (x: number, y: number): Position => x + stride * y
const sx = 2,
  sy = 2 * stride
export const directions = [
  sx,
  1 + stride,
  sy,
  -1 + stride,
  -sx,
  -1 - stride,
  -sy,
  1 - stride,
]
const step = directions.filter((_, i) => i % 2 === 0)
export const corners = directions.filter((_, i) => i % 2 === 1)

export interface Field {
  width: number
  height: number
  // One set of interchangeable starting contacts for each escape.
  contacts: Position[][]
  bridges: number[][]
  reserved: Set<Position>
}
export function external(
  p: number,
  field: Pick<Field, "width" | "height">,
): boolean {
  const [x, y] = uv(p)
  return x < 2 || x > field.width * 2 - 2 || y < 2 || y > field.height * 2 - 2
}

interface Arc {
  src: Position
  dest: Position
  used: number
  reverse: Arc
}
function link({
  src,
  dest,
  graph,
}: {
  src: Position
  dest: Position
  graph: Map<Position, Arc[]>
}): void {
  const forward = { src, dest, used: 0 } as Arc
  const back = { src: dest, dest: src, used: 1, reverse: forward }
  forward.reverse = back
  graph.get(src)!.push(forward)
  graph.get(dest)!.push(back)
}

const start = -1,
  finish = -2

function augment(graph: Map<Position, Arc[]>): boolean {
  const nodes = [start]
  const prev = new Map<number, Arc>()
  for (const p of nodes) {
    for (const edge of graph.get(p)!) {
      if (edge.used || edge.dest === start || prev.has(edge.dest)) continue
      prev.set(edge.dest, edge)
      if (edge.dest === finish) {
        let here = finish
        while (here !== start) {
          const a = prev.get(here)!
          a.used = 1
          a.reverse.used = 0
          here = a.src
        }
        return true
      }
      nodes.push(edge.dest)
    }
  }
  return false
}

function turnOrder({
  p,
  first,
  next,
}: {
  p: Position
  first: Position
  next: Position
}): number {
  const i = directions.indexOf(first - p),
    j = directions.indexOf(next - p)
  return (j - i + 8) % 8
}
// Pads enter a unit-capacity graph through the four surrounding gaps.
// A flow to the perimeter leaves room for an escape at each interior pad.
// This only assigns exits. The surface search still has to route the copper.
export function escapes(field: Field): Map<Position, Position[]> | undefined {
  // Each gap along an edge has one outgoing arc. Even an unobstructed
  // frame cannot carry more signals than its perimeter allows.
  const exits = 2 * (field.width - 1) + 2 * (field.height - 1)
  if (field.contacts.length > exits) return
  const graph = new Map<Position, Arc[]>([
    [start, []],
    [finish, []],
  ])
  const cuts = new Set<number>()
  for (const row of field.bridges)
    for (let j = 1; j < row.length; j++) cuts.add((row[j - 1] + row[j]) / 2)
  const cells: number[] = []
  for (let x = 2; x <= field.width * 2 - 2; x += 2) {
    for (let y = 2; y <= field.height * 2 - 2; y += 2) {
      const p = toP(x, y)
      if (field.reserved.has(p)) continue
      cells.push(p)
      graph.set(p, [])
    }
  }
  for (const p of cells) {
    for (const d of step) {
      if (cuts.has(p + d / 2) || field.reserved.has(p + d)) continue
      if (external(p + d, field)) {
        graph.set(p + d, [])
        link({ src: p + d, dest: finish, graph })
      }
      link({ src: p, dest: p + d, graph })
    }
  }
  // Give each signal a single unit of capacity. Multiple pads of
  // the same bridge are alternate sources, chosen by the flow itself.
  const sources: Position[] = []
  for (const pads of field.contacts) {
    // Grid cells and pads use non-negative positions.
    const source = finish - 1 - sources.length
    sources.push(source)
    graph.set(source, [])
    link({ src: start, dest: source, graph })
    for (const pad of pads) {
      graph.set(pad, [])
      link({ src: source, dest: pad, graph })
      for (const d of corners) {
        if (graph.has(pad + d)) link({ src: pad, dest: pad + d, graph })
      }
    }
  }
  for (const _ of sources) if (!augment(graph)) return
  // Pair arriving and departing edges on adjacent sides of each intersection.
  const forward = new Map<number, Map<number, number>>()
  for (const p of cells) {
    const plus = new Set<number>(),
      minus = new Set<number>()
    for (const edge of graph.get(p)!) {
      if (edge.dest === finish) continue
      const side = uv(edge.dest)
      const corner = side[0] % 2 === 1
      if (corner) {
        if (!edge.used) minus.add(edge.dest)
        continue
      }
      const same = graph.get(p)!.filter((a) => a.dest === edge.dest)
      if (same.length === 1) {
        if (edge.used) plus.add(edge.dest)
        continue
      }
      const count = same.filter((a) => a.used).length
      if (count === 0) minus.add(edge.dest)
      if (count === 2) plus.add(edge.dest)
    }
    const links = new Map<number, number>()
    while (minus.size) {
      let winner,
        value,
        cost = 9
      for (const a of minus)
        for (const b of plus) {
          const n = turnOrder({ p, first: a, next: b })
          if (n < cost) {
            cost = n
            winner = a
            value = b
          }
        }
      if (value === undefined || winner === undefined) return
      links.set(winner, value)
      minus.delete(winner)
      plus.delete(value)
    }
    forward.set(p, links)
  }
  const out = new Map<number, number[]>()
  for (const source of sources) {
    const pad = graph.get(source)!.find((a) => a.dest !== start && a.used)?.dest
    if (pad === undefined) return
    const p = graph.get(pad)!.find((a) => a.dest !== source && a.used)
    if (!p) return
    const path = [pad, p.dest]
    while (!external(path.at(-1)!, field)) {
      const next = forward.get(path.at(-1)!)?.get(path.at(-2)!)
      if (next === undefined || path.length > cells.length * 2) return
      path.push(next)
    }
    out.set(pad, path)
  }
  return out
}
