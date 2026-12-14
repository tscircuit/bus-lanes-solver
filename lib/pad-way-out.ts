import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { getPendingPads } from "./pending-via-sites"
import type {
  Obstacle,
  PcbPortId,
  Point,
  SimpleRouteJson,
  Trace,
} from "./types"
import { type Copper, clearanceToCopper } from "./vector-scene"

/** Grid step of the search around a pad, in mm. Half of a 0.05 mm step so a
 * channel exactly one trace wide between pads of a 0.5 mm grid is seen. */
const STEP_MM = 0.025

/** Farthest a waiting pad's way out may lead from the pad centre, in mm. */
export const PAD_WAY_OUT_REACH_MM = 5

/** Extra path cost, in mm, of each grid step through the room one movable
 * copper part needs, and of each movable part under the via. High enough that
 * a way out past a lane is preferred to one through it. */
const DISPLACED_STEP_COST_MM = 0.25
const DISPLACED_VIA_COST_MM = 2

const BUCKET_MM = 0.5

/** Copper of one layer bucketed by position for point queries. */
class LayerCopperIndex {
  private buckets = new Map<number, Copper[]>()
  constructor(copper: Copper[], margin: number) {
    for (const c of copper) {
      const minX = (c.rect?.minX ?? Math.min(c.a.x, c.b.x) - c.radius) - margin
      const maxX = (c.rect?.maxX ?? Math.max(c.a.x, c.b.x) + c.radius) + margin
      const minY = (c.rect?.minY ?? Math.min(c.a.y, c.b.y) - c.radius) - margin
      const maxY = (c.rect?.maxY ?? Math.max(c.a.y, c.b.y) + c.radius) + margin
      for (
        let i = Math.floor(minX / BUCKET_MM);
        i <= Math.floor(maxX / BUCKET_MM);
        i++
      )
        for (
          let j = Math.floor(minY / BUCKET_MM);
          j <= Math.floor(maxY / BUCKET_MM);
          j++
        ) {
          const key = i * 100003 + j
          const bucket = this.buckets.get(key)
          if (bucket) bucket.push(c)
          else this.buckets.set(key, [c])
        }
    }
  }
  near(x: number, y: number): Copper[] {
    return (
      this.buckets.get(
        Math.floor(x / BUCKET_MM) * 100003 + Math.floor(y / BUCKET_MM),
      ) ?? []
    )
  }
}

/** All copper bucketed per layer. */
class CopperIndex {
  private layers = new Map<string, LayerCopperIndex>()
  constructor(copper: Copper[], margin: number) {
    for (const [layer, parts] of Map.groupBy(copper, (c) => c.layer))
      this.layers.set(layer, new LayerCopperIndex(parts, margin))
  }
  near(layer: string, x: number, y: number): Copper[] {
    return this.layers.get(layer)?.near(x, y) ?? []
  }
  get layerNames(): string[] {
    return [...this.layers.keys()]
  }
}

/** How a pad that waits for a later request can still get out: along its own
 * layer to a spot where a through via fits, or to a via its net already has. */
export type PadWayOut = {
  /** Centre line on the pad's layer, pad centre first. Board mm, +X right,
   * +Y up. Every segment is parallel to an axis. */
  path: Point[]
  /** Where the via goes: the last point of `path`. */
  via: Point
  /** Whether `via` is a via the pad's net already has. */
  joinsExistingVia: boolean
  /** Movable copper that has to leave for this way out; empty when it is
   * free as the board stands. */
  displaced: Copper[]
}

/**
 * Finds ways out for waiting pads beside `fixedCopper`. `movableCopper` is
 * copper that could still be routed differently: a way out avoids it when it
 * can and reports the parts it has to displace when it cannot. Returns `null`
 * when the pad has no way out within PAD_WAY_OUT_REACH_MM even with all
 * movable copper gone. Board coordinates in mm.
 */
export function createPadWayOutFinder(params: {
  input: SimpleRouteJson
  fixedCopper: Copper[]
  movableCopper?: Copper[]
}): (pad: Obstacle) => PadWayOut | null {
  const { input, movableCopper = [] } = params
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const halfWidth = input.minTraceWidth / 2
  const viaRadius = (input.minViaPadDiameter ?? 0.3) / 2
  const margin = viaRadius + clearance
  const fixed = new CopperIndex(params.fixedCopper, margin)
  const movable = new CopperIndex(movableCopper, margin)
  const layerNames = [...new Set([...fixed.layerNames, ...movable.layerNames])]
  const isRound = (c: Copper) =>
    !c.rect && c.a.x === c.b.x && c.a.y === c.b.y && c.radius > 0
  // A via is round copper present at one spot on every layer of the board.
  const viaSpots = new Map<string, number>()
  for (const c of params.fixedCopper)
    if (isRound(c)) {
      const key = `${c.a.x},${c.a.y}`
      viaSpots.set(key, (viaSpots.get(key) ?? 0) + 1)
    }
  const isVia = (c: Copper) =>
    isRound(c) && (viaSpots.get(`${c.a.x},${c.a.y}`) ?? 0) >= input.layerCount

  return (pad) => {
    const layer = pad.layers[0]!
    const own = new Set<string>(pad.connectedTo)
    const ownership = new Map<Copper, boolean>()
    const isOwn = (c: Copper) => {
      let result = ownership.get(c)
      if (result === undefined) {
        result = c.owners.some((id) => own.has(id))
        ownership.set(c, result)
      }
      return result
    }
    const padMinX = pad.center.x - pad.width / 2
    const padMaxX = pad.center.x + pad.width / 2
    const padMinY = pad.center.y - pad.height / 2
    const padMaxY = pad.center.y + pad.height / 2
    const round = (pad as { shape?: string }).shape === "circle"
    /** Distance from a point to the pad's edge; negative inside. */
    const padDistance = (x: number, y: number) => {
      if (round)
        return Math.hypot(x - pad.center.x, y - pad.center.y) - pad.width / 2
      const dx = Math.max(padMinX - x, 0, x - padMaxX)
      const dy = Math.max(padMinY - y, 0, y - padMaxY)
      if (dx > 0 || dy > 0) return Math.hypot(dx, dy)
      return -Math.min(x - padMinX, padMaxX - x, y - padMinY, padMaxY - y)
    }
    const point = { x: 0, y: 0 }
    /** Parts of `index` on `layerName` closer than `room` to the point. */
    const blocking = (
      index: CopperIndex,
      layerName: string,
      room: number,
      all: boolean,
    ): Copper[] | boolean => {
      let found: Copper[] | undefined
      for (const c of index.near(layerName, point.x, point.y)) {
        if (isOwn(c)) continue
        if (clearanceToCopper(point, point, c) >= room - 1e-6) continue
        if (!all) return true
        ;(found ??= []).push(c)
      }
      return all ? (found ?? []) : false
    }
    /** Whether fixed copper of another net on `layerName` is closer than
     * `room` to the point. */
    const fixedBlocks = (layerName: string, room: number): boolean =>
      blocking(fixed, layerName, room, false) as boolean
    const n = Math.round(PAD_WAY_OUT_REACH_MM / STEP_MM)
    const width = 2 * n + 1
    const cost = new Float64Array(width * width).fill(Infinity)
    const parent = new Int32Array(width * width).fill(-1)
    const start = n * width + n
    cost[start] = 0
    // Binary heap of [cost, cell].
    const heap: Array<[number, number]> = [[0, start]]
    const push = (entry: [number, number]) => {
      heap.push(entry)
      for (let i = heap.length - 1; i > 0; ) {
        const up = (i - 1) >> 1
        if (heap[up]![0] <= heap[i]![0]) break
        ;[heap[up], heap[i]] = [heap[i]!, heap[up]!]
        i = up
      }
    }
    const pop = (): [number, number] => {
      const top = heap[0]!
      const last = heap.pop()!
      if (heap.length) {
        heap[0] = last
        for (let i = 0; ; ) {
          let least = i
          for (const child of [2 * i + 1, 2 * i + 2])
            if (child < heap.length && heap[child]![0] < heap[least]![0])
              least = child
          if (least === i) break
          ;[heap[least], heap[i]] = [heap[i]!, heap[least]!]
          i = least
        }
      }
      return top
    }
    let goal:
      | { cell: number; total: number; joins: boolean; under: Copper[] }
      | undefined
    while (heap.length) {
      const [g, cell] = pop()
      if (g > cost[cell]! + 1e-9) continue
      if (goal && g >= goal.total) break
      const i = (cell % width) - n
      const j = Math.floor(cell / width) - n
      point.x = pad.center.x + i * STEP_MM
      point.y = pad.center.y + j * STEP_MM
      const distanceToPad = padDistance(point.x, point.y)
      // A via the pad's net already has ends the way out.
      const ownVia = fixed
        .near(layer, point.x, point.y)
        .find(
          (c) =>
            isOwn(c) &&
            isVia(c) &&
            Math.hypot(c.a.x - point.x, c.a.y - point.y) <=
              c.radius - halfWidth,
        )
      if (ownVia && distanceToPad > 0) {
        goal = { cell, total: g, joins: true, under: [] }
        break
      }
      // A new via stays off its own pad and clear of every other net on
      // every layer.
      if (
        distanceToPad >= viaRadius - 1e-6 &&
        layerNames.every((name) => !fixedBlocks(name, viaRadius + clearance))
      ) {
        const under = layerNames.flatMap(
          (name) =>
            blocking(movable, name, viaRadius + clearance, true) as Copper[],
        )
        const total = g + DISPLACED_VIA_COST_MM * under.length
        if (!goal || total < goal.total)
          goal = { cell, total, joins: false, under }
        if (!under.length) break
      }
      for (const [di, dj] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const ni = i + di
        const nj = j + dj
        if (Math.abs(ni) > n || Math.abs(nj) > n) continue
        const next = (nj + n) * width + (ni + n)
        point.x = pad.center.x + ni * STEP_MM
        point.y = pad.center.y + nj * STEP_MM
        let step = STEP_MM
        if (padDistance(point.x, point.y) > 0) {
          if (fixedBlocks(layer, halfWidth + clearance)) continue
          step +=
            DISPLACED_STEP_COST_MM *
            (blocking(movable, layer, halfWidth + clearance, true) as Copper[])
              .length
        }
        if (g + step < cost[next]! - 1e-9) {
          cost[next] = g + step
          parent[next] = cell
          push([g + step, next])
        }
      }
    }
    if (!goal) return null
    const cells: number[] = []
    for (let cell = goal.cell; cell !== -1; cell = parent[cell]!)
      cells.push(cell)
    cells.reverse()
    const toPoint = (cell: number): Point => ({
      x: pad.center.x + ((cell % width) - n) * STEP_MM,
      y: pad.center.y + (Math.floor(cell / width) - n) * STEP_MM,
    })
    const displaced = new Set<Copper>(goal.under)
    for (const cell of cells) {
      const p = toPoint(cell)
      point.x = p.x
      point.y = p.y
      if (padDistance(p.x, p.y) <= 0) continue
      for (const c of blocking(
        movable,
        layer,
        halfWidth + clearance,
        true,
      ) as Copper[])
        displaced.add(c)
    }
    // Keep only the corners of the axis-parallel path.
    const path: Point[] = []
    for (const [index, cell] of cells.entries()) {
      const before = cells[index - 1]
      const after = cells[index + 1]
      if (
        before !== undefined &&
        after !== undefined &&
        cell - before === after - cell
      )
        continue
      path.push(toPoint(cell))
    }
    return {
      path,
      via: path.at(-1)!,
      joinsExistingVia: goal.joins,
      displaced: [...displaced],
    }
  }
}

/** A pad that waits for a later request, with its native pad. */
export type WaitingPad = { pcb_port_id: PcbPortId; pad: Obstacle }

/** Pads of nets that this request neither routes nor receives as supplied
 * copper: a later request still has to get out of them. */
export function getWaitingPads(input: SimpleRouteJson): WaitingPad[] {
  const requestPorts = new Set(
    input.connections.flatMap((connection) =>
      connection.pointsToConnect.map((point) => point.pcb_port_id),
    ),
  )
  return getPendingPads(input)
    .filter(({ port }) => !requestPorts.has(port))
    .map(({ pad, port }) => ({ pcb_port_id: port, pad }))
}

/** A way out as copper of the pad's net: its surface run on the pad's layer
 * and, unless it joins a via of the net, the via on every layer. */
export function wayOutCopper(
  input: SimpleRouteJson,
  pad: Obstacle,
  wayOut: PadWayOut,
): Copper[] {
  const layer = pad.layers[0]!
  const copper: Copper[] = wayOut.path.slice(1).map((point, index) => ({
    a: wayOut.path[index]!,
    b: point,
    radius: input.minTraceWidth / 2,
    layer,
    owners: pad.connectedTo,
  }))
  if (!wayOut.joinsExistingVia)
    for (const viaLayer of getCopperLayerNames(input.layerCount))
      copper.push({
        a: wayOut.via,
        b: wayOut.via,
        radius: (input.minViaPadDiameter ?? 0.3) / 2,
        layer: viaLayer,
        owners: pad.connectedTo,
      })
  return copper
}

/** A way out's copper as obstacles of the pad's net, so the way out stays
 * open to the pad itself. The shapes are the copper's own: a disc on every
 * layer for the via, a box with a disc at each end for a run. */
export function wayOutKeepouts(
  input: SimpleRouteJson,
  pad: Obstacle,
  copper: Copper[],
): Obstacle[] {
  const layer = pad.layers[0]!
  const disc = (center: Point, radius: number, layers: string[]): Obstacle => ({
    type: "rect",
    shape: "circle",
    center: { x: center.x, y: center.y },
    width: 2 * radius,
    height: 2 * radius,
    layers,
    connectedTo: pad.connectedTo,
  })
  return copper
    .filter((part) => part.layer === layer)
    .flatMap((part): Obstacle[] =>
      part.a === part.b
        ? [disc(part.a, part.radius, getCopperLayerNames(input.layerCount))]
        : [
            {
              type: "rect",
              center: {
                x: (part.a.x + part.b.x) / 2,
                y: (part.a.y + part.b.y) / 2,
              },
              // Runs are axis-parallel.
              width: Math.abs(part.b.x - part.a.x) || 2 * part.radius,
              height: Math.abs(part.b.y - part.a.y) || 2 * part.radius,
              layers: [layer],
              connectedTo: pad.connectedTo,
            },
            disc(part.a, part.radius, [layer]),
            disc(part.b, part.radius, [layer]),
          ],
    )
}

/** A waiting pad that movable copper walls in, with the way out that
 * displaces the least of that copper. */
export type WalledPad = WaitingPad & {
  wayOut: PadWayOut
  /** The way out as copper of the pad's net: its surface run on the pad's
   * layer and, unless it joins a via of the net, the via on every layer. */
  copper: Copper[]
  /** The same as obstacles of the pad's net, one box per copper part, so the
   * way out stays open to the pad itself. */
  keepouts: Obstacle[]
}

/**
 * The waiting pads among `pads` that `movableCopper` walls in: beside
 * `fixedCopper` alone the pad has a way out, beside the movable copper as
 * well it has none. Stops after `limit` pads. Board coordinates in mm.
 */
export function findWalledPads(params: {
  input: SimpleRouteJson
  pads: WaitingPad[]
  fixedCopper: Copper[]
  movableCopper: Copper[]
  limit?: number
}): WalledPad[] {
  const { input, pads, movableCopper, limit = Infinity } = params
  const findWayOut = createPadWayOutFinder({
    input,
    fixedCopper: [...params.fixedCopper, ...movableCopper],
  })
  let findLeastDisplacingWayOut: ReturnType<typeof createPadWayOutFinder>
  const walled: WalledPad[] = []
  for (const { pcb_port_id, pad } of pads) {
    if (walled.length >= limit) break
    if (findWayOut(pad)) continue
    findLeastDisplacingWayOut ??= createPadWayOutFinder({
      input,
      fixedCopper: params.fixedCopper,
      movableCopper,
    })
    const wayOut = findLeastDisplacingWayOut(pad)
    // A pad with no way out beside the fixed copper alone is not the
    // movable copper's to keep open.
    if (!wayOut) continue
    const copper = wayOutCopper(input, pad, wayOut)
    const keepouts = wayOutKeepouts(input, pad, copper)
    walled.push({ pcb_port_id, pad, wayOut, copper, keepouts })
  }
  return walled
}

/**
 * The waiting pads among `pads` that a step walled in: beside `fixedCopper`
 * and the copper `before` the step the pad has a way out, beside the copper
 * `after` it the pad has none. Each comes with a way out that the copper from
 * before leaves open. Board coordinates in mm.
 */
export function findNewlyWalledPads(params: {
  input: SimpleRouteJson
  pads: WaitingPad[]
  fixedCopper: Copper[]
  before: Copper[]
  after: Copper[]
}): WalledPad[] {
  const { input, pads, fixedCopper, before, after } = params
  const findWayOut = createPadWayOutFinder({
    input,
    fixedCopper: [...fixedCopper, ...after],
  })
  let findWayOutBefore: ReturnType<typeof createPadWayOutFinder>
  const walled: WalledPad[] = []
  for (const { pcb_port_id, pad } of pads) {
    if (findWayOut(pad)) continue
    findWayOutBefore ??= createPadWayOutFinder({
      input,
      fixedCopper: [...fixedCopper, ...before],
    })
    const wayOut = findWayOutBefore(pad)
    if (!wayOut) continue
    const copper = wayOutCopper(input, pad, wayOut)
    const keepouts = wayOutKeepouts(input, pad, copper)
    walled.push({ pcb_port_id, pad, wayOut, copper, keepouts })
  }
  return walled
}

/** True when the route comes within `clearance` of a kept way out. */
export function routeCrossesWayOut(params: {
  trace: Trace
  wayOut: Copper[]
  clearance: number
}): boolean {
  const { trace, wayOut, clearance } = params
  for (let index = 1; index < trace.route.length; index++) {
    const a = trace.route[index - 1]!
    const b = trace.route[index]!
    if (a.route_type !== "wire" || b.route_type !== "wire") continue
    for (const part of wayOut)
      if (
        part.layer === b.layer &&
        clearanceToCopper(a, b, part) - b.width / 2 < clearance
      )
        return true
  }
  return false
}
