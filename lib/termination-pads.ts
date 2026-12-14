import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { MAX_SITE_SURFACE_LENGTH } from "./expanded-signal-sites"
import type {
  Obstacle,
  PcbPortId,
  Point,
  SimpleRouteJson,
  Trace,
} from "./types"
import { type Copper, clearanceToCopper, fixedCopper } from "./vector-scene"

type PortPad = Obstacle & { circuitJsonMetadata?: { pcb_port_id?: PcbPortId } }

/** How far, in mm along either axis from a termination pad's centre, its own
 * layer is searched for copper of its own net. Such a pad sits beside the
 * package it terminates, so copper of its net farther away belongs to another
 * part of the board rather than to its own escape. */
const MAX_TERMINATION_NET_SEARCH_LENGTH_MM = 10

/** Grid moves of a search on one layer: the four sides and the four corners. */
const GRID_MOVES = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
] as const

/** A pad on the net of one of the request's connections that no connection
 * ends at, such as a termination resistor beside the lane. A later request
 * still routes to it. */
type TerminationPad = { pad: Obstacle; pcb_port_id: PcbPortId }

/** A termination pad that the routed lanes seal, with keepouts covering the
 * path on its layer, left open by the request's own copper, to the via of its
 * lane that the later request routes to. */
export type SealedTerminationPad = {
  pcb_port_id: PcbPortId
  /** Empty when the pad has no lane via or no path to it on its layer. */
  laneViaPathKeepouts: Obstacle[]
}

/** Design rules of one search around a pad. */
type EscapeRules = {
  /** Distance between grid points, in mm. */
  stepMm: number
  traceRadiusMm: number
  viaRadiusMm: number
  clearanceMm: number
  copperLayers: string[]
  bounds: SimpleRouteJson["bounds"]
}

/** Copper around one pad, split by what an escape from it must do. */
type EscapeScene = {
  pad: Obstacle
  padCopper: Copper
  /** Copper of other nets on every layer: a via must clear it. */
  otherNets: Copper[]
  /** Copper of other nets on the pad's layer: an escape must clear it. */
  otherNetsOnPadLayer: Copper[]
  /** Routes of the pad's net on its layer: reaching one joins the net. */
  ownNetRoutesOnPadLayer: Copper[]
}

/** Termination pads of the request's lane nets. Pads on every copper layer
 * are left out: a plated hole is its own via. */
function getTerminationPads(input: SimpleRouteJson): TerminationPad[] {
  const copperLayers = getCopperLayerNames(input.layerCount)
  const terminalPorts = new Set(
    input.connections.flatMap((connection) =>
      connection.pointsToConnect.map((point) => point.pcb_port_id),
    ),
  )
  const laneNetIds = new Set(
    input.connections.flatMap((connection) => [
      connection.name,
      ...(connection.source_trace_id ? [connection.source_trace_id] : []),
    ]),
  )
  return input.obstacles.flatMap((pad) => {
    const pcb_port_id = (pad as PortPad).circuitJsonMetadata?.pcb_port_id
    if (
      !pad.componentId ||
      !pcb_port_id ||
      terminalPorts.has(pcb_port_id) ||
      copperLayers.every((layer) => pad.layers.includes(layer)) ||
      !pad.connectedTo.some((id) => laneNetIds.has(id))
    )
      return []
    return [{ pad, pcb_port_id }]
  })
}

/** The copper within MAX_TERMINATION_NET_SEARCH_LENGTH_MM of the pad along
 * either axis that an escape from it can meet. */
function getEscapeScene(
  params: { pad: Obstacle; copper: Copper[] },
  rules: EscapeRules,
): EscapeScene {
  const { pad, copper } = params
  const layer = pad.layers[0]!
  const reachMm =
    Math.SQRT2 * MAX_TERMINATION_NET_SEARCH_LENGTH_MM +
    rules.viaRadiusMm +
    rules.clearanceMm +
    rules.stepMm
  const nearby = copper.filter(
    (part) => clearanceToCopper(pad.center, pad.center, part) < reachMm,
  )
  const otherNets = nearby.filter(
    (part) => !part.owners.some((owner) => pad.connectedTo.includes(owner)),
  )
  return {
    pad,
    padCopper: fixedCopper({
      layerCount: rules.copperLayers.length,
      minTraceWidth: 2 * rules.traceRadiusMm,
      bounds: rules.bounds,
      connections: [],
      obstacles: [pad],
    })[0]!,
    otherNets,
    otherNetsOnPadLayer: otherNets.filter((part) => part.layer === layer),
    ownNetRoutesOnPadLayer: nearby.filter(
      (part) =>
        part.layer === layer &&
        !part.rect &&
        part.owners.some((owner) => pad.connectedTo.includes(owner)),
    ),
  }
}

/** Whether a trace of the pad's net can pass through `point`. */
function canTracePass(
  params: { scene: EscapeScene; point: Point },
  rules: EscapeRules,
): boolean {
  const { scene, point } = params
  return (
    clearanceToCopper(point, point, scene.padCopper) <= 0 ||
    scene.otherNetsOnPadLayer.every(
      (part) =>
        clearanceToCopper(point, point, part) >=
        rules.traceRadiusMm + rules.clearanceMm,
    )
  )
}

/** Whether a through via centred on `point` fits: inside the board, its land
 * beside the pad rather than on it, and clear of every other net. */
function canHoldVia(
  params: { scene: EscapeScene; point: Point },
  rules: EscapeRules,
): boolean {
  const { scene, point } = params
  const { viaRadiusMm, bounds } = rules
  return (
    point.x - viaRadiusMm >= bounds.minX &&
    point.x + viaRadiusMm <= bounds.maxX &&
    point.y - viaRadiusMm >= bounds.minY &&
    point.y + viaRadiusMm <= bounds.maxY &&
    clearanceToCopper(point, point, scene.padCopper) >= viaRadiusMm &&
    scene.otherNets.every(
      (part) =>
        !rules.copperLayers.includes(part.layer) ||
        clearanceToCopper(point, point, part) >=
          viaRadiusMm + rules.clearanceMm,
    )
  )
}

/**
 * Searches the pad's own layer, on a grid centred on the pad, for a path from
 * the pad, returning the grid points along the shortest path to the first
 * point that `isGoal` accepts, or null when no such point is reached within
 * MAX_TERMINATION_NET_SEARCH_LENGTH_MM of the pad centre along either axis.
 */
function searchPadLayer(
  params: { scene: EscapeScene; isGoal: (point: Point) => boolean },
  rules: EscapeRules,
): Point[] | null {
  const { scene, isGoal } = params
  const { pad } = scene
  const cells = Math.ceil(MAX_TERMINATION_NET_SEARCH_LENGTH_MM / rules.stepMm)
  const rowLength = 2 * cells + 1
  // Grid cells as offsets from the pad centre, numbered row by row; each
  // reached cell keeps the cell it was reached from.
  const startCell = cells * rowLength + cells
  const reachedFrom = new Map<number, number>([[startCell, -1]])
  const queue: number[] = [startCell]
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head]!
    const i = Math.floor(cell / rowLength) - cells
    const j = (cell % rowLength) - cells
    const point = {
      x: pad.center.x + i * rules.stepMm,
      y: pad.center.y + j * rules.stepMm,
    }
    if (isGoal(point)) {
      const path: Point[] = []
      for (let at = cell; at !== -1; at = reachedFrom.get(at)!)
        path.unshift({
          x: pad.center.x + (Math.floor(at / rowLength) - cells) * rules.stepMm,
          y: pad.center.y + ((at % rowLength) - cells) * rules.stepMm,
        })
      return path
    }
    for (const [di, dj] of GRID_MOVES) {
      const ni = i + di
      const nj = j + dj
      if (Math.abs(ni) > cells || Math.abs(nj) > cells) continue
      const next = (ni + cells) * rowLength + nj + cells
      if (reachedFrom.has(next)) continue
      const nextPoint = {
        x: pad.center.x + ni * rules.stepMm,
        y: pad.center.y + nj * rules.stepMm,
      }
      if (!canTracePass({ scene, point: nextPoint }, rules)) continue
      reachedFrom.set(next, cell)
      queue.push(next)
    }
  }
  return null
}

/** Whether the pad escapes on its own layer: to a route of its own net, or to
 * a via site within MAX_SITE_SURFACE_LENGTH, the reach of the solver's own
 * via sites from a pad. */
function hasLocalEscape(
  params: { pad: Obstacle; copper: Copper[] },
  rules: EscapeRules,
): boolean {
  const scene = getEscapeScene(params, rules)
  const { center } = params.pad
  return (
    searchPadLayer(
      {
        scene,
        isGoal: (point) =>
          scene.ownNetRoutesOnPadLayer.some(
            (part) =>
              clearanceToCopper(point, point, part) <= rules.traceRadiusMm,
          ) ||
          (Math.abs(point.x - center.x) <= MAX_SITE_SURFACE_LENGTH &&
            Math.abs(point.y - center.y) <= MAX_SITE_SURFACE_LENGTH &&
            canHoldVia({ scene, point }, rules)),
      },
      rules,
    ) !== null
  )
}

/** The via of the pad's own lanes nearest the pad that reaches its layer: a
 * later request routes the pad to it. */
function getLaneVia(
  params: { pad: Obstacle; traces: Trace[] },
  rules: EscapeRules,
): Point | null {
  const { pad, traces } = params
  const layer = pad.layers[0]!
  let nearest: Point | null = null
  let nearestDistanceMm = Number.POSITIVE_INFINITY
  for (const trace of traces) {
    if (
      !pad.connectedTo.some(
        (id) => id === trace.connection_name || id === trace.source_trace_id,
      )
    )
      continue
    for (const point of trace.route) {
      if (point.route_type !== "via") continue
      const layers = point.layers ?? rules.copperLayers
      if (!layers.includes(layer)) continue
      const distanceMm = Math.hypot(
        point.x - pad.center.x,
        point.y - pad.center.y,
      )
      if (distanceMm >= nearestDistanceMm) continue
      nearest = { x: point.x, y: point.y }
      nearestDistanceMm = distanceMm
    }
  }
  return nearest
}

/** Keepouts along a path on the pad's layer, one per straight run, a trace
 * wide. Points on the pad, and points near enough to the lane via that a
 * keepout there would crowd it, are left out. They carry no net, so no lane
 * takes them for a pad of its own. */
function getPathKeepouts(
  params: { scene: EscapeScene; path: Point[]; laneVia: Point },
  rules: EscapeRules,
): Obstacle[] {
  const { scene, path, laneVia } = params
  const layer = scene.pad.layers[0]!
  const keptPath = path.filter(
    (point) =>
      clearanceToCopper(point, point, scene.padCopper) > 0 &&
      Math.hypot(point.x - laneVia.x, point.y - laneVia.y) >
        rules.viaRadiusMm + rules.clearanceMm + rules.traceRadiusMm,
  )
  const keepouts: Obstacle[] = []
  let runStart = 0
  for (let at = 1; at <= keptPath.length; at++) {
    const start = keptPath[runStart]!
    const end = keptPath[at - 1]!
    const next = keptPath[at]
    const runDirection = Math.atan2(end.y - start.y, end.x - start.x)
    const nextDirection = next
      ? Math.atan2(next.y - end.y, next.x - end.x)
      : runDirection
    const continuesRun =
      next !== undefined &&
      Math.hypot(next.x - end.x, next.y - end.y) <=
        Math.SQRT2 * rules.stepMm + 1e-9 &&
      (at - 1 === runStart || Math.abs(nextDirection - runDirection) < 1e-6)
    if (continuesRun) continue
    keepouts.push({
      type: "rect",
      center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
      width:
        Math.hypot(end.x - start.x, end.y - start.y) + 2 * rules.traceRadiusMm,
      height: 2 * rules.traceRadiusMm,
      ccwRotationDegrees: (runDirection * 180) / Math.PI,
      layers: [layer],
      connectedTo: [],
    })
    runStart = at
  }
  return keepouts
}

/**
 * Termination pads that `traces` seal: with `traces` a pad reaches neither a
 * route of its own net on its layer nor a via site within the reach of the
 * solver's own via sites, while without them it reaches one. Each pad that
 * the request's own copper leaves a path on its layer to the via of its lane,
 * where a later request routes it, gets keepouts along that path. Board
 * coordinates in mm, +X right, +Y up.
 */
export function getSealedTerminationPads(params: {
  input: SimpleRouteJson
  traces: Trace[]
}): SealedTerminationPad[] {
  const { input, traces } = params
  const pads = getTerminationPads(input)
  if (!pads.length) return []
  const rules: EscapeRules = {
    stepMm: input.minTraceWidth / 2,
    traceRadiusMm: input.minTraceWidth / 2,
    viaRadiusMm: (input.minViaPadDiameter ?? 0.3) / 2,
    clearanceMm:
      input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075,
    copperLayers: getCopperLayerNames(input.layerCount),
    bounds: input.bounds,
  }
  const supplied = fixedCopper(input)
  // Routes as fixed copper, so that their vias keep their diameter.
  const routed = fixedCopper({ ...input, obstacles: [], traces })
  const siteReachMm =
    Math.SQRT2 * MAX_SITE_SURFACE_LENGTH + rules.viaRadiusMm + rules.clearanceMm
  const sealed: SealedTerminationPad[] = []
  for (const { pad, pcb_port_id } of pads) {
    // Routes beyond the reach of its via sites leave those sites open.
    if (
      !routed.some(
        (part) => clearanceToCopper(pad.center, pad.center, part) < siteReachMm,
      )
    )
      continue
    if (hasLocalEscape({ pad, copper: [...supplied, ...routed] }, rules))
      continue
    // Without these routes the pad has no escape either: they did not seal it.
    if (!hasLocalEscape({ pad, copper: supplied }, rules)) continue
    const laneVia = getLaneVia({ pad, traces }, rules)
    const scene = getEscapeScene({ pad, copper: supplied }, rules)
    const path =
      laneVia &&
      searchPadLayer(
        {
          scene,
          isGoal: (point) =>
            Math.hypot(point.x - laneVia.x, point.y - laneVia.y) <=
            rules.viaRadiusMm,
        },
        rules,
      )
    sealed.push({
      pcb_port_id,
      laneViaPathKeepouts:
        laneVia && path ? getPathKeepouts({ scene, path, laneVia }, rules) : [],
    })
  }
  return sealed
}
