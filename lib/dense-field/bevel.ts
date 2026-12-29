import { toBoard, toGrid } from "./field"
import type { BallField, XY } from "./model"
import { simplify } from "../geometry"

export function simplifyPath(ps: XY[], context: BallField): XY[] {
  return simplify(ps.map((q) => toBoard(q, context))).map((item) =>
    toGrid(item, context),
  )
}

export function bevel(ps: XY[], context: BallField): XY[] {
  const path = simplifyPath(ps, context)
  const z = [path[0]]
  for (let i = 1; i < path.length - 1; i++) {
    const [x, y] = path[i],
      [ax, ay] = path[i - 1],
      [bx, by] = path[i + 1]
    if ((ax - x) * (bx - x) + (ay - y) * (by - y) === 0) {
      const d = Math.min(
        0.5,
        Math.hypot(ax - x, ay - y) * 0.4,
        Math.hypot(bx - x, by - y) * 0.4,
      )
      for (const [u, v] of [path[i - 1], path[i + 1]]) {
        const t = d / Math.hypot(u - x, v - y)
        z.push([x + t * (u - x), y + t * (v - y)])
      }
    } else z.push(path[i])
  }
  return [...z, path.at(-1)!]
}
