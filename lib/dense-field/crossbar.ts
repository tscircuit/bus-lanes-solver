import { toGrid, toBoard } from "./field"
import { surfaceVia } from "./fan"
import {
  routeLaunch,
  groupRails,
  fromPad,
  fromDenseRow,
  rotateRow,
  fromDensePad,
} from "./project"
import { bevel } from "./bevel"
import type {
  BallField,
  Point,
  Terminal,
  Trace,
  PlacedBank,
  Subgroups,
  Leg,
  Search,
  Rail,
} from "./model"
import type { Wire } from "../types"
import { clear } from "./copper"
import { offsetPath } from "../coupled-pair-routing"
import { siteSearch } from "../route-site-row"
import { sharedPadTraces } from "../assemble-bank"

// The package exits are already fixed at this point. Reserve all of them
// while routing the opposite pads, including banks that have no launch yet.
export class ConnectorRows {
  readonly placed: PlacedBank[] = []
  readonly launch = new Map<Rail, number>()
  readonly rails: {
    columnRail: Rail
    outerRail: Rail
    upperRail: Rail
    innerFacing: Rail
    outerFacing: Rail
    southRail: Rail
    innerReturn: Rail
    outerReturn: Rail
    nearTap: Rail
    farTap: Rail
    cornerTap: Rail
  }
  private readonly rows: Rail[]
  private readonly height: number
  private readonly side: number
  constructor(
    { rows, groups }: { rows: Rail[]; groups: Subgroups },
    private readonly context: BallField,
  ) {
    const { frame, input, unit } = context

    this.rows = rows
    const [columnRail, outerRail, upperRail] = [
      groups.column,
      groups.outer,
      groups.top,
    ].map((group) => rows[group[0].i])
    const [innerFacing, outerFacing, southRail, cornerTap] = groups.southTap
      .map((group) => rows[group[0].i])
      .sort((a, b) => b.sites.length - a.sites.length || a.i - b.i)
    const [innerReturn, outerReturn] = groups.rows.map(
      (group) => rows[group[0].i],
    )
    const [nearTap, farTap] = groups.upperTap.map((group) => rows[group[0].i])
    const west = Math.min(
      ...outerRail.bank.pins.map((p) => toGrid(p.from, context)[0]),
    )
    const span = columnRail.sites.length
    const gap = frame.east * 2
    const launch = this.launch
    launch.set(columnRail, Math.ceil(columnRail.origin[0]) + 1)
    launch.set(outerRail, Math.round(west - span * Math.SQRT2) + 1)
    launch.set(upperRail, Math.round(upperRail.origin[0] + span + 4))
    // Leave one pitch per gap at the connector. Place all three
    // launch rows at that edge, in the same order as the landing rows.
    const fanWidth = innerFacing.sites.length - 1
    launch.set(innerFacing, innerFacing.origin[0] - fanWidth)
    launch.set(
      southRail,
      launch.get(innerFacing)! - 2 * innerFacing.sites.length,
    )
    launch.set(outerFacing, launch.get(southRail)! + 4)
    launch.set(cornerTap, Math.round(cornerTap.origin[0]) + gap + 2)
    const gapToDrill =
      input.defaultObstacleMargin! +
      (input.minTraceWidth + input.minViaPadDiameter!) / 2
    const drillPitch = input.defaultObstacleMargin! + input.minViaPadDiameter!
    launch.set(
      innerReturn,
      toGrid(outerRail.sites[0], context)[1] + (gapToDrill + drillPitch) / unit,
    )
    launch.set(outerReturn, launch.get(innerReturn)! - 2)
    const height = toGrid(columnRail.sites[0], context)[1] + span * 4 + 6
    const side = toGrid(upperRail.sites[0], context)[0] + gap + 10
    launch.set(nearTap, side - 8)
    launch.set(farTap, height - 2)
    this.rails = {
      columnRail,
      outerRail,
      upperRail,
      innerFacing,
      outerFacing,
      southRail,
      innerReturn,
      outerReturn,
      nearTap,
      farTap,
      cornerTap,
    }
    this.height = height
    this.side = side
  }
  private paths(r: Rail): Point[][] {
    const { context, height, side } = this
    const { unit } = context
    const { columnRail, upperRail } = this.rails
    const span = columnRail.sites.length
    const x = this.launch.get(r)!
    const start = r.sites[0]
    const [u, v] = toGrid(start, context)
    const d = 4
    let p: Point[] | undefined
    if (r === columnRail)
      p = [
        start,
        toBoard([u, height - d], context),
        toBoard([u - d, height], context),
        toBoard([x, height], context),
      ]
    if (r === upperRail) {
      const h = height + span * d + 14
      p = [
        start,
        toBoard([side - d, v], context),
        toBoard([side, v + d], context),
        toBoard([side, h - 6], context),
        toBoard([side - 6, h], context),
        toBoard([x, h], context),
      ]
    }
    if (p) {
      const spine = p
      return r.sites.map((_, j) => offsetPath(spine, -unit * d * j).reverse())
    }
    return r.sites.map((t) => [
      r.horizontal
        ? { ...t, x: toBoard([x, 0], context).x }
        : { ...t, y: toBoard([0, x], context).y },
      t,
    ])
  }

  sites(r: Rail): Point[] {
    return this.paths(r).map((path) => path[0])
  }

  private wire(p: Point, layer = "top"): Wire {
    return {
      ...p,
      width: this.context.input.minTraceWidth,
      layer,
      route_type: "wire",
    }
  }
  private escape({
    rail,
    index,
    path,
    suffix,
  }: {
    rail: Rail
    index: number
    path: Point[]
    suffix: "a" | "z"
  }): Trace {
    const c = rail.bank.pins[index].connection
    const site = path.at(-1)!
    return {
      type: "pcb_trace",
      pcb_trace_id: "escape_" + c.name + suffix,
      connection_name: c.name,
      source_trace_id: c.source_trace_id,
      route: [
        ...path.map((p) => this.wire(p)),
        surfaceVia(toGrid(site, this.context), this.context),
        this.wire(site, "bottom"),
      ],
    }
  }
  private stitch(r: Rail, launch: Point[][]): PlacedBank {
    const b = r.bank
    const traces: (Omit<Trace, "route"> & { route: Wire[] })[] = []
    const escapes: Trace[] = []
    const corridors = this.paths(r)
    for (const [j, { connection: c, from }] of b.pins.entries()) {
      const base = {
        type: "pcb_trace" as const,
        pcb_trace_id: c.name,
        connection_name: c.name,
        source_trace_id: c.source_trace_id,
      }
      const route = corridors[j].map((p) => this.wire(p, "bottom"))
      if (from !== c.pointsToConnect[0]) route.reverse()
      traces.push({ ...base, route })

      escapes.push(
        this.escape({ rail: r, index: j, path: launch[j], suffix: "a" }),
      )
      escapes.push(
        this.escape({ rail: r, index: j, path: r.approaches[j], suffix: "z" }),
      )
    }
    const connections = b.pins.map(({ connection }, j) => {
      const { route } = traces[j]
      return { ...connection, pointsToConnect: [route[0], route.at(-1)!] }
    })
    const plan = {
      input: { ...b.input, connections, traces: escapes },
      traces,
      escapes,
    }
    return { request: b.input, plan }
  }

  private board(): BallField["input"] {
    const request = this.context.input
    const pending = this.rows.filter(
      (r) => !this.placed.some((p) => p.request === r.bank.input),
    )
    const connections = [
      ...this.placed.flatMap((p) => p.request.connections),
      ...pending.flatMap((r) => r.bank.input.connections),
    ]
    const traces = [
      ...this.placed.flatMap((p) => p.plan.escapes),
      ...pending.flatMap((rail) =>
        rail.approaches.map((path, index) =>
          this.escape({ rail, index, path, suffix: "z" }),
        ),
      ),
    ]
    return {
      ...request,
      traces: sharedPadTraces({ request, connections, traces }),
    }
  }
  *route({
    from,
    sites,
    options = {},
  }: {
    from: Terminal[]
    sites: Point[]
    options?: Search
  }): Generator<void, Point[][] | undefined> {
    const state = siteSearch({
      input: this.board(),
      pads: [...from, ...sites.map((p) => ({ ...p, layer: "top" }))],
      margin: options.margin || 16,
    })
    if (!state) return
    state.pads = from
    const g = state.search.grid
    if (options.wall) {
      for (let j = 0; j < g.area; j++) {
        const [x, y] = toGrid(g.point(j), this.context)
        if (options.wall(x, y)) state.fixed[j] = -1
      }
    }
    return yield* routeLaunch({
      state,
      sites,
      options: {
        limit: 8200000,
        passes: 113,
        modes: [fromPad, fromDenseRow, rotateRow, fromDensePad],

        ...options,
      },
    })
  }

  add(r: Rail, paths: Point[][]): boolean {
    if (
      paths.length !== r.bank.pins.length ||
      paths.some((path) => !path.length)
    )
      return false
    const item = this.stitch(r, paths)
    const traces = [...this.placed, item].flatMap(({ plan }) => [
      ...plan.traces,
      ...plan.escapes,
    ])
    if (!clear(this.context.input, traces)) return false
    this.placed.push(item)
    return true
  }
  *project(r: Rail, options: Search = {}): Generator<void, boolean> {
    const paths = yield* this.route({
      from: connectorPads(r),
      sites: this.sites(r),
      options,
    })
    if (!paths) return false
    return this.add(r, paths)
  }
}

export function connectorPads(r: Rail): Terminal[] {
  return r.bank.pins.map((p) => p.from)
}
export function* connectRows(
  { lines, groups }: { lines: Leg[]; groups: Subgroups },
  context: BallField,
): Generator<void, ConnectorRows | undefined> {
  const rows = groupRails(lines, context)
  if (!rows) return
  const bundle = new ConnectorRows({ rows, groups }, context)
  const { columnRail, outerRail, upperRail, nearTap } = bundle.rails
  // Keep the approach to the perpendicular connector clear for its
  // parallel bundle. Earlier surface searches otherwise split the row.
  const westEdge = outerRail.origin[0] - 30
  const approach = toGrid(outerRail.sites[0], context)[1] - 25
  const first = yield* bundle.project(outerRail, {
    margin: 22,
    passes: 98,
    limit: 8600000,
    wall: (x, y) => x > westEdge && y < approach,
  })
  if (!first) return
  const line = bundle.sites(columnRail)
  const start = bundle.launch.get(columnRail)!
  const lift = connectorPads(columnRail).map((from, j) => {
    const y = toGrid(from, context)[1]
    const x = start + 24 - 1.13 * j,
      h = 40 - 0.58 * j,
      w = start - 2 - 1.01 * j,
      t = toGrid(line[j], context)[1]
    return [
      from,
      ...bevel(
        [
          [x - 0.6, y],
          [x, y + 0.6],
          [x, h],
          [w, h + x - w],
          [w, t - 1],
          [w + 1, t],
          [start, t],
        ],
        context,
      ).map((p) => toBoard(p, context)),
    ]
  })
  if (!bundle.add(columnRail, lift)) return
  if (!(yield* bundle.project(upperRail)) || !(yield* bundle.project(nearTap)))
    return
  return bundle
}
