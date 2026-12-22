import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import { distance } from "./geometry"
import type { Obstacle, Point, SimpleRouteJson, Trace } from "./types"
import { clearanceToCopper, fixedCopper } from "./vector-scene"

type ComponentId = NonNullable<Obstacle["componentId"]>

function getGridPads(input: SimpleRouteJson): Map<ComponentId, Obstacle[]> {
  const groups = new Map<ComponentId, Obstacle[]>()
  for (const pad of input.obstacles) {
    if (!pad.componentId || pad.shape !== "circle" || pad.layers.length !== 1)
      continue
    const pads = groups.get(pad.componentId) ?? []
    pads.push(pad)
    groups.set(pad.componentId, pads)
  }
  return groups
}

// Follow the pitch and orientation of the local square array.
function interstices(pad: Obstacle, pads: Obstacle[]): Point[] {
  let nearest: Point | undefined
  let pitch = Infinity
  for (const neighbor of pads) {
    const step = distance(pad.center, neighbor.center)
    if (step < 1e-6 || step >= pitch) continue
    pitch = step
    nearest = neighbor.center
  }
  if (!nearest) return []
  const { x, y } = pad.center
  const dx = (nearest.x - x) / 2
  const dy = (nearest.y - y) / 2
  return [-1, 1].flatMap((a) =>
    [-1, 1].map((b) => ({
      x: x + a * dx - b * dy,
      y: y + a * dy + b * dx,
    })),
  )
}

function alreadyDropped(pad: Obstacle, drops: Trace[]): boolean {
  return drops.some((t) =>
    t.route.some(
      (p) =>
        p.route_type === "wire" &&
        p.layer === pad.layers[0] &&
        distance(p, pad.center) < 1e-6,
    ),
  )
}

/** A staged bus can have plane drops on one face and pending BGA
 * drops on the other. Keep the last drillable interstice clear before
 * tuning the lanes. These sites do not create routes or vias. */
export function remainingPlaneSites({
  input,
  escapes,
}: {
  input: SimpleRouteJson
  escapes: Trace[]
}): Obstacle[] {
  if (
    !input.traces?.length ||
    input.allowViaInPad ||
    input.allowBlindAndBuriedVias
  )
    return []
  const owners = new Set(
    input.obstacles.filter((o) => o.isCopperPour).flatMap((o) => o.connectedTo),
  )
  const drops = input.traces.filter(
    (t) => t.connection_name && owners.has(t.connection_name),
  )
  if (!drops.length) return []

  const diameter = input.minViaPadDiameter ?? 0.6
  const gap =
    input.minViaEdgeToPadEdgeClearance ??
    input.minTraceToPadEdgeClearance ??
    input.defaultObstacleMargin ??
    0.1
  const layers = getCopperLayerNames(input.layerCount)
  const traces = [...input.traces, ...escapes]
  const vias = traces.flatMap((t) =>
    t.route.filter((p) => p.route_type === "via"),
  )
  const staticCopper = fixedCopper({
    ...input,
    obstacles: input.obstacles.filter((o) => !o.isCopperPour),
    traces: [],
  })
  const routedCopper = fixedCopper({ ...input, obstacles: [], traces })
  const sites: Obstacle[] = []
  for (const pads of getGridPads(input).values()) {
    for (const pad of pads) {
      if (
        !pad.connectedTo.some((id) => owners.has(id)) ||
        alreadyDropped(pad, drops)
      )
        continue
      const free = interstices(pad, pads).filter((point) =>
        vias.every(
          (via) =>
            distance(point, via) >=
            (diameter + (via.via_diameter ?? diameter)) / 2 + gap - 1e-8,
        ),
      )
      // Only consider cells pinched by two or more neighboring drills.
      if (!free.length || free.length > 2) continue
      const sameNet = new Set(pad.connectedTo)
      const available = free.filter(
        (point) =>
          staticCopper.every(
            (piece) =>
              clearanceToCopper(point, point, piece) >=
              diameter / 2 + gap - 1e-8,
          ) &&
          routedCopper.every(
            (piece) =>
              clearanceToCopper(point, point, piece) >=
                diameter / 2 + gap - 1e-8 ||
              piece.owners.some((id) => sameNet.has(id)),
          ),
      )
      if (available.length !== 1) continue
      const center = available[0]
      if (sites.some((site) => distance(site.center, center) < 1e-6)) continue
      sites.push({
        type: "rect",
        shape: "circle",
        center,
        width: diameter,
        height: diameter,
        layers,
        connectedTo: pad.connectedTo,
      })
    }
  }
  return sites
}
