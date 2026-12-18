import type { SimpleRouteJson, Terminal } from "./types"

/** A native SMT pad can contain the via land without enlarging its copper. */
export function isDrillablePad({
  input,
  point,
  viaDiameter,
}: {
  input: SimpleRouteJson
  point: Terminal
  viaDiameter: number
}): boolean {
  return input.obstacles.some(
    (obstacle) =>
      obstacle.componentId &&
      obstacle.layers.includes(point.layer) &&
      Math.hypot(obstacle.center.x - point.x, obstacle.center.y - point.y) <
        1e-6 &&
      Math.min(obstacle.width, obstacle.height) >= viaDiameter - 1e-6,
  )
}
