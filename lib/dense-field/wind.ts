import { toBoard } from "./field"
import { bevel } from "./bevel"
import type { BallField, XY, Pin, Leg } from "./model"
import { type Copper, fixedCopper, VectorScene } from "../vector-scene"

export function windReturns(
  {
    returns,
    corner,
    upper,
    taps,
  }: { returns: Pin[]; corner: Leg[]; upper: Leg[]; taps: Leg[] },
  context: BallField,
): Leg[] | undefined {
  const { input } = context
  const copper = fixedCopper(input)

  const paths = [],
    fixed: typeof copper = []
  for (const { path, site } of taps)
    reservePath({ walk: path, site, fixed }, context)
  for (const q of returns)
    reservePath({ walk: [], site: q.site, fixed }, context)
  if (!corner.length || upper.length < corner.length + returns.length) return
  const start = corner[0].site[0]
  let level = returns.at(-1)!.site[1] - returns.length - corner.length + 1
  for (const [i, t] of corner.entries()) {
    const [x, y] = t.site
    const [u, v] = upper[i].path[0]
    const target = start + i
    const move = x - target
    let found = false
    for (let k = level - 1; k > level - 40; k--) {
      const h = y - 3 - i / 2
      if (k >= h - move - 1) continue
      const path = [
        t.site,
        [x, h],
        [target, h - move],
        [target, k],
        [u, k],
        [u, v],
      ]
      if (!isClear({ q: t, path, copper, fixed }, context)) continue
      level = k
      found = true
      reservePath({ walk: path, fixed }, context)
      paths.push({
        ...t,
        path: [...t.path.slice(0, -1), ...path, ...upper[i].path.slice(1)],
        site: upper[i].site,
      })
      break
    }
    if (!found) {
      return
    }
  }
  let ceiling = level + corner.length - 1
  {
    const ent = Array.from(returns.entries()).reverse()
    for (const [i, t] of ent) {
      const [x, y] = t.site
      const top = upper[corner.length + i]
      const [u] = top.site
      const edge = x + (i + 1 === returns.length ? 0 : returns.length - i - 0.5)
      let found = false
      for (let k = y; k > ceiling; k -= 0.5) {
        const path = [top.site, [u, k], [edge, k], [edge, y], t.site]
        if (!isClear({ q: t, path, copper, fixed }, context)) continue
        found = true
        reservePath({ walk: path, fixed }, context)
        paths.push({ ...t, path: [...top.path, ...path.slice(1)] })
        break
      }
      if (!found) {
        return
      }
    }
  }
  return paths
}

function reservePath(
  { walk, site, fixed }: { walk: XY[]; site?: XY; fixed: Copper[] },
  context: BallField,
): void {
  const { input } = context
  if (site)
    fixed.push({
      a: toBoard(site, context),
      b: toBoard(site, context),
      radius: input.minViaPadDiameter! / 2,
      owners: [],
      layer: "top" as const,
    })
  for (let j = 1; j < walk.length; j++)
    fixed.push({
      a: toBoard(walk[j - 1], context),
      b: toBoard(walk[j], context),
      radius: input.minTraceWidth / 2,
      owners: [],
      layer: "top" as const,
    })
}
function isClear(
  {
    q,
    path,
    copper,
    fixed,
  }: { q: Pin; path: XY[]; copper: Copper[]; fixed: Copper[] },
  context: BallField,
): boolean {
  const { input, banks } = context
  const b = banks[q.i]
  const site = q.site && toBoard(q.site, context)
  return new VectorScene(input, b.pins[q.j].connection, b.width, [
    ...copper,
    ...fixed.filter(
      (t) =>
        !site ||
        t.a.x !== site.x ||
        t.a.y !== site.y ||
        t.radius !== input.minViaPadDiameter! / 2,
    ),
  ]).pathVisible(bevel(path, context).map((p) => toBoard(p, context)))
}
