import { toBoard, toGrid } from "./field"
import type { BallField, Trace, XY, Leg, FanOptions } from "./model"
import type { Via } from "../types"
import { siteSearch, routeSites } from "../route-site-row"

type LeadKey = string

export function surfaceVia([x, y]: XY, context: BallField): Via {
  const { input } = context
  return {
    ...toBoard([x, y], context),
    route_type: "via" as const,
    from_layer: "top" as const,
    to_layer: "bottom",
    via_diameter: input.minViaPadDiameter,
    via_hole_diameter: input.minViaHoleDiameter,
    layers: ["top", "bottom"],
  }
}

export function* routeFan(
  { rs, bounds, options = {} }: { rs: Leg[]; bounds: XY; options?: FanOptions },
  context: BallField,
): Generator<void, number | Leg[] | undefined> {
  const { input, frame } = context

  const pads = [],
    owners = new Map<LeadKey, number>()
  const [xmin, ymin, xmax, ymax] = bounds

  for (const r of rs) {
    const end = r.path.at(-1)!
    if (!owners.has(leadKey(r)))
      owners.set(
        leadKey(r),
        pads.push({ ...toBoard(end, context), layer: "top" }),
      )
  }
  const state = siteSearch({
    input,
    pads: [
      ...pads,
      { ...toBoard([xmin, ymin], context), layer: "top" },
      { ...toBoard([xmax, ymax], context), layer: "top" },
    ],
    margin: 1,
  })
  if (!state) return
  state.pads = pads
  const { grid: g } = state.search
  for (const a of options.fixed ?? []) {
    const path = a.path
    const own = owners.get("" + (a.root || path.at(-1)!)) || -1
    const route: Trace["route"] = path.map((p) => ({
      ...toBoard(p, context),
      layer: "top" as const,
      width: input.minTraceWidth,
      route_type: "wire",
    }))
    if (a.site) route.push(surfaceVia(a.site, context))
    g.reserveTrace({ type: "pcb_trace", pcb_trace_id: "reserve", route }, own)
  }
  for (let j = 0; j < g.area; j++) {
    const [x, y] = toGrid(g.point(j), context)
    if (
      (!options.allowInterior &&
        x > frame.west &&
        x < frame.east &&
        y > frame.south &&
        y < frame.north) ||
      x < xmin ||
      x > xmax ||
      y < ymin ||
      y > ymax ||
      options.out?.(x, y)
    )
      g.blocked[j] = -1
  }
  state.fixed.set(g.blocked)
  const sites = rs.map((r) => toBoard(r.site, context))
  // A gate is an intermediate wire crossing at the edge of this
  // search window. Only the actual end of a row gets a plated hole.
  const gates = new Set(
    rs.filter((r) => r.gate).map((r) => g.cell(toBoard(r.site, context))),
  )
  const indices = rs.map((r) => owners.get(leadKey(r))! - 1)
  const obs = rs.filter(
    (r, i) => !r.gate && state.fixed[g.vias + g.cell(sites[i])],
  )
  if (obs.length) {
    return
  }
  let best = Infinity
  for (const dense of options.dense || [true])
    for (const rotate of options.rotations || [1])
      for (const fromPads of options.fromPads || [true]) {
        const trial = {
          passes: options.passes || 55,
          dense,
          rotate,
          conflicts: Infinity,
          heuristic: options.heuristic || 1.25,
          avoidSiblingDrills: !options.allowSiblingDrills,
        }
        const paths = yield* routeSites({
          state,
          sites,
          wireOnly: gates,
          padIndices: indices,
          fromPads,
          trial,
          expansions: options.expansions || 1500000,
        })
        if (paths)
          return rs.map((r, i) => ({
            ...r,
            root: r.path.at(-1)!,
            path: [
              ...r.path.slice(0, -1),
              ...paths[i].map((item) => toGrid(item, context)),
            ],
          }))

        if (trial.conflicts === Infinity && best === Infinity) return
        best = Math.min(best, trial.conflicts)
      }
  return best
}

function leadKey(leg: Leg): LeadKey {
  return leg.path.at(-1)!.join(",")
}
