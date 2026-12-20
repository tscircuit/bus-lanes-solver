import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { getComponentPad } from "./get-component-pad"
import { getPadGridSites } from "./pad-grid-sites"
import { getWaitingPads } from "./pad-way-out"
import type {
  Connection,
  ConnectionName,
  Obstacle,
  Point,
  SimpleRouteJson,
  Terminal,
  Trace,
} from "./types"
import { clearanceToCopper, fixedCopper, VectorScene } from "./vector-scene"

interface EscapeOptions {
  targetLayers: ReadonlyMap<ConnectionName, string>
  viaDiameter: number
  viaHoleDiameter: number
  traceWidth: number
  holeToHoleClearance?: number
}

export interface ExtendedPadEscapes {
  /** The request with every extended escape supplied as fixed copper and its
   * terminal moved to the escape's via on the carrier layer. */
  input: SimpleRouteJson
  traces: Trace[]
}

/** Rows of via sites considered beyond a package's outermost pads. */
const EXTERIOR_SITE_ROWS = 2

/** Extra pad-layer length, in pad pitches, that a signal runs to leave a via
 * site to a pad that waits for a later request and has no other site. A pad
 * with several open sites spreads this over them. */
const WAITING_PAD_SITE_COST_PITCHES = 2

interface Endpoint {
  connection: Connection
  pointIndex: number
  point: Terminal
}

interface Edge {
  to: number
  capacity: number
  cost: number
  reverse: number
  forward: boolean
}

/** Unit-capacity minimum-cost flow by successive shortest paths. */
class EscapeFlow {
  readonly edges: Edge[][] = []
  node(): number {
    this.edges.push([])
    return this.edges.length - 1
  }
  connect(from: number, to: number, cost: number): void {
    this.edges[from].push({
      to,
      capacity: 1,
      cost,
      reverse: this.edges[to].length,
      forward: true,
    })
    this.edges[to].push({
      to: from,
      capacity: 0,
      cost: -cost,
      reverse: this.edges[from].length - 1,
      forward: false,
    })
  }
  /** Saturate as many unit paths as exist, cheapest first. */
  run(source: number, sink: number): void {
    for (;;) {
      const cost = this.edges.map(() => Infinity)
      const previous: ([number, number] | undefined)[] = []
      const queued = this.edges.map(() => false)
      const queue = [source]
      cost[source] = 0
      for (let head = 0; head < queue.length; head++) {
        const from = queue[head]
        queued[from] = false
        for (const [index, edge] of this.edges[from].entries()) {
          if (!edge.capacity || cost[from] + edge.cost >= cost[edge.to] - 1e-9)
            continue
          cost[edge.to] = cost[from] + edge.cost
          previous[edge.to] = [from, index]
          if (!queued[edge.to]) {
            queued[edge.to] = true
            queue.push(edge.to)
          }
        }
      }
      if (cost[sink] === Infinity) return
      for (let node = sink; node !== source; ) {
        const [from, index] = previous[node]!
        const edge = this.edges[from][index]
        edge.capacity--
        this.edges[node][edge.reverse].capacity++
        node = from
      }
    }
  }
  /** The node a saturated forward edge leaves `from` for, if any. */
  next(from: number): number | undefined {
    return this.edges[from].find((edge) => edge.forward && !edge.capacity)?.to
  }
}

/** A pad grid's adjacent via sites can be blocked from another layer or
 * outnumbered by the signals that need one. Then some signals must run
 * between the pads on their own layer to a site farther out. Choose all sites
 * of a package together: one signal per site and per channel between pads,
 * with the least total pad-layer length. Only the signals that leave their
 * adjacent sites are returned; the others keep the ordinary site matcher.
 * Points are board-world mm (+X right, +Y up). Input is immutable. */
export function getExtendedPadEscapes(
  input: SimpleRouteJson,
  options: EscapeOptions,
): ExtendedPadEscapes | null {
  const copper = fixedCopper(input)
  const suppliedCopper = fixedCopper({ ...input, obstacles: [] })
  const physicalLayers = getCopperLayerNames(input.layerCount)
  /** The pads to escape, grouped by component and pad layer in the order
   * they are met. */
  const groups: {
    componentId: string
    layer: Connection["pointsToConnect"][number]["layer"]
    members: { pad: Obstacle; connection: Connection; pointIndex: number }[]
  }[] = []
  for (const connection of input.connections) {
    const target = options.targetLayers.get(connection.name)
    if (!target || connection.pointsToConnect.length !== 2) continue
    for (const [pointIndex, point] of connection.pointsToConnect.entries()) {
      if (point.layers || point.layer === target) continue
      const pad = getComponentPad({ input, connection, point })
      if (!pad?.componentId) continue
      const owners = [
        connection.name,
        connection.source_trace_id,
        point.pointId,
        point.pcb_port_id,
      ]
      const hasSuppliedCopper = suppliedCopper.some(
        (c) =>
          c.layer === point.layer &&
          c.owners.some((owner) => owners.includes(owner)) &&
          clearanceToCopper(point, point, c) <= 1e-8,
      )
      if (hasSuppliedCopper) continue
      let group = groups.find(
        (candidate) =>
          candidate.componentId === pad.componentId &&
          candidate.layer === point.layer,
      )
      if (!group) {
        group = {
          componentId: pad.componentId,
          layer: point.layer,
          members: [],
        }
        groups.push(group)
      }
      group.members.push({ pad, connection, pointIndex })
    }
  }

  const waitingPads = groups.length ? getWaitingPads(input) : []
  const escapes: { endpoint: Endpoint; path: Point[] }[] = []
  for (const { componentId, layer, members } of groups) {
    const grid = getPadGridSites({
      input,
      copper,
      componentId,
      layer,
      exteriorRows: EXTERIOR_SITE_ROWS,
      viaDiameter: options.viaDiameter,
      viaHoleDiameter: options.viaHoleDiameter,
      holeToHoleClearance: options.holeToHoleClearance,
    })
    if (!grid) continue
    const { columns, rows, site } = grid
    const channels = new VectorScene(
      input,
      {
        name: "",
        pointsToConnect: [0, 1].map(() => ({ ...site(0, 0), layer })),
      },
      options.traceWidth,
      copper,
    )

    // A site that a waiting pad of this package could take costs the
    // signal that takes it instead that pad's share of it.
    const pitch = Math.hypot(
      site(1, 0).x - site(0, 0).x,
      site(1, 0).y - site(0, 0).y,
    )
    const siteCost = new Map<number, number>()
    for (const { pad } of waitingPads) {
      if (pad.componentId !== componentId || !pad.layers.includes(layer))
        continue
      const start = { ...pad.center, layer }
      const padScene = new VectorScene(
        input,
        { name: "", pointsToConnect: [start, start] },
        options.traceWidth,
        copper.filter(
          (c) => !c.owners.some((owner) => pad.connectedTo.includes(owner)),
        ),
      )
      const open = grid
        .sitesAround(pad.center)
        .filter(
          ([column, row]) =>
            column >= 0 &&
            column < columns &&
            row >= 0 &&
            row < rows &&
            grid.viaFits(column, row) &&
            padScene.visible(start, site(column, row)),
        )
      for (const [column, row] of open) {
        const id = column * rows + row
        siteCost.set(
          id,
          (siteCost.get(id) ?? 0) +
            (WAITING_PAD_SITE_COST_PITCHES * pitch) / open.length,
        )
      }
    }

    const flow = new EscapeFlow()
    const source = flow.node()
    const sink = flow.node()
    const enter: number[] = []
    const leave: number[] = []
    for (let column = 0; column < columns; column++)
      for (let row = 0; row < rows; row++) {
        const id = column * rows + row
        enter[id] = flow.node()
        leave[id] = flow.node()
        flow.connect(enter[id], leave[id], 0)
        if (grid.viaFits(column, row))
          flow.connect(leave[id], sink, siteCost.get(id) ?? 0)
      }
    for (let column = 0; column < columns; column++)
      for (let row = 0; row < rows; row++)
        for (const [nextColumn, nextRow] of [
          [column + 1, row],
          [column, row + 1],
        ]) {
          if (nextColumn >= columns || nextRow >= rows) continue
          const a = site(column, row)
          const b = site(nextColumn, nextRow)
          if (!channels.visible(a, b)) continue
          const length = Math.hypot(b.x - a.x, b.y - a.y)
          const from = column * rows + row
          const to = nextColumn * rows + nextRow
          flow.connect(leave[from], enter[to], length)
          flow.connect(leave[to], enter[from], length)
        }
    const endpoints: (Endpoint & { node: number })[] = []
    for (const { pad, connection, pointIndex } of members) {
      const point = connection.pointsToConnect[pointIndex]
      const padScene = new VectorScene(
        input,
        connection,
        options.traceWidth,
        copper,
      )
      const node = flow.node()
      flow.connect(source, node, 0)
      for (const [siteColumn, siteRow] of grid.sitesAround(pad.center)) {
        const first = site(siteColumn, siteRow)
        if (!padScene.visible(point, first)) continue
        flow.connect(
          node,
          enter[siteColumn * rows + siteRow],
          Math.hypot(first.x - point.x, first.y - point.y),
        )
      }
      endpoints.push({ connection, pointIndex, point, node })
    }
    flow.run(source, sink)
    for (const endpoint of endpoints) {
      const path: Point[] = []
      let node = flow.next(endpoint.node)
      while (node !== undefined && node !== sink) {
        const id = enter.indexOf(node)
        if (id >= 0) path.push(site(Math.floor(id / rows), id % rows))
        node = flow.next(node)
      }
      if (node === sink && path.length > 1) escapes.push({ endpoint, path })
    }
  }
  if (!escapes.length) return null

  const traces = escapes.map(({ endpoint, path }): Trace => {
    const { connection, pointIndex, point } = endpoint
    const target = options.targetLayers.get(connection.name)!
    const end = path.at(-1)!
    return {
      type: "pcb_trace",
      pcb_trace_id: `extended_dogbone_${connection.name}_${pointIndex}`,
      connection_name: connection.name,
      route: [
        ...[point, ...path].map(({ x, y }) => ({
          route_type: "wire" as const,
          x,
          y,
          layer: point.layer,
          width: options.traceWidth,
        })),
        {
          route_type: "via",
          x: end.x,
          y: end.y,
          from_layer: point.layer,
          to_layer: target,
          layers: physicalLayers,
          via_diameter: options.viaDiameter,
          via_hole_diameter: options.viaHoleDiameter,
        },
        {
          route_type: "wire",
          x: end.x,
          y: end.y,
          layer: target,
          width: options.traceWidth,
        },
      ],
    }
  })
  return {
    input: {
      ...input,
      connections: input.connections.map((connection) => ({
        ...connection,
        pointsToConnect: connection.pointsToConnect.map((point, pointIndex) => {
          const escape = escapes.find(
            ({ endpoint }) =>
              endpoint.connection === connection &&
              endpoint.pointIndex === pointIndex,
          )
          if (!escape) return point
          const { x, y } = escape.path.at(-1)!
          return {
            x,
            y,
            layer: options.targetLayers.get(connection.name)!,
          }
        }),
      })),
      traces: [...(input.traces ?? []), ...traces],
    },
    traces,
  }
}
