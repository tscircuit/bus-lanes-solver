import { simplifyPath } from "./bevel"
import type { BallField, XY } from "./model"

export function trim(path: XY[], context: BallField): XY[] {
  const p = simplifyPath(path, context)
  for (let i = 1; i < p.length - 1; i++) {
    const [a, b] = p[i - 1],
      [x, y] = p[i],
      [u, v] = p[i + 1]
    if ((a - x) * (u - x) + (b - y) * (v - y) <= 0) continue
    const d = Math.min(
      Math.max(Math.abs(a - x), Math.abs(b - y)),
      Math.max(Math.abs(u - x), Math.abs(v - y)),
    )
    const first = [x + d * Math.sign(a - x), y + d * Math.sign(b - y)]
    const second = [x + d * Math.sign(u - x), y + d * Math.sign(v - y)]
    p.splice(i, 1, first, second)
    return trim(p, context)
  }
  return p
}
