import { packPoint, unpackPoint } from "./input"
import type { BallField, Point, Cut } from "./model"
import { uv, external, toP } from "./cuts"
import { siteSearch, routeSites } from "../route-site-row"
import { distance } from "../geometry"

function perimeterExit(
  { p, exit = false }: { p: number; exit?: boolean },
  context: BallField,
): number | undefined {
  const { width, height } = context

  let [x, y] = uv(p)
  const a = 2 * width,
    b = 2 * height
  if (y === Number(!exit)) return toP(x, -1)
  if (y === b - Number(!exit)) return toP(x, b + 1)
  if (x === Number(!exit)) return toP(-1, y)
  if (x === a - Number(!exit)) return toP(a + 1, y)
}

export function perimeterSites(v: Cut, context: BallField): Map<number, Point> {
  const { banks: banksInField, pitch, grid } = context

  const sites = new Map<number, Point>()

  for (const { i, d, a } of v.rows)
    for (const [j, pin] of banksInField[i].pins.entries()) {
      const pad = packPoint(pin.to, context),
        site = a + j * d

      const center = unpackPoint(pad, context)
      const point = unpackPoint(site, context)
      // Off-frame points use signed coordinates, including negative fanout rows.
      if (d === 2 || d === -2) {
        const prev = v.rows.find((r) => r.i === i)!.inside[0]
        point.y = unpackPoint(prev[1], context).y
        point.x =
          unpackPoint(prev[1], context).x + ((site - prev[1]) * pitch) / 2
      }
      if (distance(center, point) < pitch * 0.8) {
        sites.set(pad, point)
      }
    }
  for (const [p, path] of v.paths)
    sites.set(
      p,
      unpackPoint(
        perimeterExit({ p: path.at(-1)!, exit: true }, context)!,
        context,
      ),
    )
  for (const pad of grid.keys())
    if (!sites.has(pad) && external(pad, v.field)) {
      sites.set(pad, unpackPoint(perimeterExit({ p: pad }, context)!, context))
    }
  return sites
}

export function* routeInterior(
  { v, sites }: { v: Cut; sites: Map<number, Point> },
  context: BallField,
): Generator<void, Map<number, Point[]> | undefined> {
  const { grid, input, width, height } = context

  const all = [...sites.keys()]
  if (all.some((p) => !grid.has(p))) return
  const pads = all.map((p) => grid.get(p)!.to)
  const targets = [...sites.values()]
  const state = siteSearch({ input, pads, margin: 3 })
  if (!state) return
  const { grid: g } = state.search
  for (const b of v.field.bridges) {
    const owner = all.findIndex((p) => b.includes(p))
    g.reserveTrace(
      {
        type: "pcb_trace",
        pcb_trace_id: "reserve",
        route: b.map((p) => ({
          ...unpackPoint(p, context),
          layer: "top" as const,
          width: input.minTraceWidth,
          route_type: "wire",
        })),
      },
      owner + 1,
    )
  }
  const low = unpackPoint(toP(-1, -1), context),
    high = unpackPoint(toP(2 * width + 1, 2 * height + 1), context)
  for (let i = 0; i < g.area; i++) {
    const p = g.point(i)
    if (
      p.x < low.x - 1e-5 ||
      p.x > high.x + 1e-5 ||
      p.y < low.y - 1e-5 ||
      p.y > high.y + 1e-5
    )
      g.blocked[i] = -1
  }
  state.fixed.set(g.blocked)
  if (targets.some((site) => state.fixed[g.vias + g.cell(site)])) return
  for (const fromPads of [true, false])
    for (const rotate of [1, 0]) {
      const trial = {
        passes: 52,
        heuristic: 1.27,
        dense: true,
        rotate,
        conflicts: Infinity,
      }
      const leads = yield* routeSites({
        state,
        sites: targets,
        trial,
        fromPads,
        expansions: 240000,
      })
      if (leads) return new Map(leads.map((path, j) => [all[j], path]))
    }
}
