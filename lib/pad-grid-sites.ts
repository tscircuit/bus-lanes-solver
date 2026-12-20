import { getCopperLayerNames } from "@tscircuit/fanout-solver"
import type { Connection, Point, SimpleRouteJson } from "./types"
import { VectorScene, type Copper } from "./vector-scene"

const GRID_TOLERANCE_MM = 1e-4

/** The via sites between and around the pads of one grid package. Sites form
 * the pad grid shifted by half a pitch; site (0, 0) lies `exteriorRows` sites
 * outside the package's first pad. Board-world mm (+X right, +Y up). */
export interface PadGridSites {
  columns: number
  rows: number
  site(column: number, row: number): Point
  /** The four sites around a pad centre, as [column, row]. */
  sitesAround(pad: Point): [number, number][]
  /** Whether a through via at the site clears the copper of every net. */
  viaFits(column: number, row: number): boolean
}

/** Evenly spaced pad coordinates along one axis, or null off a regular grid. */
function gridAxis(values: number[]): { origin: number; pitch: number } | null {
  const sorted = [...values].sort((a, b) => a - b)
  const unique = sorted.filter(
    (value, index) => !index || value - sorted[index - 1] > GRID_TOLERANCE_MM,
  )
  if (unique.length < 2) return null
  const pitch = Math.min(...unique.slice(1).map((v, i) => v - unique[i]))
  const regular = unique.every((value) => {
    const steps = (value - unique[0]) / pitch
    return Math.abs(steps - Math.round(steps)) * pitch <= GRID_TOLERANCE_MM
  })
  return regular ? { origin: unique[0], pitch } : null
}

/** Null when the package's pads on `layer` do not lie on a regular grid. */
export function getPadGridSites(params: {
  input: SimpleRouteJson
  /** `fixedCopper(input)`, shared by the caller's other searches. */
  copper: Copper[]
  componentId: string
  layer: string
  exteriorRows: number
  viaDiameter: number
  viaHoleDiameter: number
  holeToHoleClearance?: number
}): PadGridSites | null {
  const { input, copper, componentId, layer, exteriorRows } = params
  const pads = input.obstacles.filter(
    (o) => o.componentId === componentId && o.layers.includes(layer),
  )
  const xAxis = gridAxis(pads.map((pad) => pad.center.x))
  const yAxis = gridAxis(pads.map((pad) => pad.center.y))
  if (!xAxis || !yAxis) return null
  const index = (value: number, axis: { origin: number; pitch: number }) =>
    Math.round((value - axis.origin) / axis.pitch)
  const columns =
    Math.max(...pads.map((pad) => index(pad.center.x, xAxis))) +
    2 * exteriorRows
  const rows =
    Math.max(...pads.map((pad) => index(pad.center.y, yAxis))) +
    2 * exteriorRows
  const site = (column: number, row: number): Point => ({
    x: xAxis.origin + (column - exteriorRows + 0.5) * xAxis.pitch,
    y: yAxis.origin + (row - exteriorRows + 0.5) * yAxis.pitch,
  })
  const anyNet = (onLayer: string): Connection => ({
    name: "",
    pointsToConnect: [0, 1].map(() => ({ ...site(0, 0), layer: onLayer })),
  })
  const viaLands = getCopperLayerNames(input.layerCount).map(
    (onLayer) =>
      new VectorScene(input, anyNet(onLayer), params.viaDiameter, copper),
  )
  const suppliedVias = (input.traces ?? []).flatMap((trace) =>
    trace.route.filter((point) => point.route_type === "via"),
  )
  const holeSpacing = params.viaHoleDiameter + (params.holeToHoleClearance ?? 0)
  const fits = new Map<number, boolean>()
  return {
    columns,
    rows,
    site,
    sitesAround: (pad) => {
      const column = index(pad.x, xAxis) + exteriorRows
      const row = index(pad.y, yAxis) + exteriorRows
      return [
        [column - 1, row - 1],
        [column - 1, row],
        [column, row - 1],
        [column, row],
      ]
    },
    viaFits: (column, row) => {
      const id = column * rows + row
      let result = fits.get(id)
      if (result === undefined) {
        const point = site(column, row)
        result =
          viaLands.every((land) => land.visible(point, point)) &&
          suppliedVias.every(
            (via) =>
              Math.hypot(via.x - point.x, via.y - point.y) >=
              holeSpacing - 1e-9,
          )
        fits.set(id, result)
      }
      return result
    },
  }
}
