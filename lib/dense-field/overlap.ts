import { rotateRow, fromDenseRow, fromPad, fromDensePad } from "./project"
import { type ConnectorRows, connectorPads } from "./crossbar"
import { toBoard, toGrid } from "./field"
import { bevel } from "./bevel"
import type { BallField } from "./model"

export function* outerJoin(
  bundle: ConnectorRows,
  context: BallField,
): Generator<void, boolean | undefined> {
  const { outerReturn } = bundle.rails
  const east = Math.round(outerReturn.origin[0]) - 31
  const fan = bundle.sites(outerReturn)
  const top = bundle.launch.get(outerReturn)! - 13
  const gates = fan.map((_, j) => toBoard([east, top + 2 * j], context))
  const paths = yield* bundle.route({
    from: connectorPads(outerReturn),
    sites: gates,
    options: {
      wall: (x) => x < east,
      modes: [rotateRow, fromDenseRow, fromPad, fromDensePad],
      limit: 3600000,
      passes: 75,
    },
  })
  if (!paths) return
  const walk = paths.map((z, j) => {
    const [x, end] = toGrid(fan[j], context)
    const y = top + 1.25 * j
    return [
      ...z,
      toBoard([east - 3 + j * 0.5, top + 2 * j], context),
      toBoard([east - 3 - j * 0.25, y], context),
      toBoard([x + end - y, y], context),
      fan[j],
    ]
  })
  return bundle.add(outerReturn, walk)
}

export function* overlap(
  bundle: ConnectorRows,
  context: BallField,
): Generator<void, boolean | undefined> {
  const { nearTap, innerReturn } = bundle.rails
  const y =
    Math.round((innerReturn.origin[1] + bundle.launch.get(innerReturn)!) / 2) +
    28
  const x = Math.round(nearTap.origin[0]) + 6
  const gates = connectorPads(innerReturn).map((_, j, a) => ({
    ...toBoard([x + 2 * ((j + a.length - 1) % a.length), y], context),
    layer: "top" as const,
  }))

  const split = yield* bundle.route({
    from: gates,
    sites: bundle.sites(innerReturn),
    options: {
      wall: (_, v) => v > y,
      // Route the consecutive gates first. The wrapped lead crosses the
      // whole row and can otherwise close off the near-side entrances.
      modes: [{ ...fromDenseRow, rotate: 1 }, fromDenseRow, rotateRow],
      limit: 6500000,
    },
  })
  if (!split) return
  const head = yield* bundle.route({
    from: connectorPads(innerReturn),
    sites: gates,
    options: {
      wall: (_, v) => v < y,
      margin: 18,
      modes: [fromDenseRow, rotateRow],
      limit: 6500000,
    },
  })
  if (!head) return
  const result = head.map((a, j) => {
    const edge = bevel(
      [a.at(-2)!, a.at(-1)!, split[j][1]].map((item) => toGrid(item, context)),
      context,
    ).map((p) => toBoard(p, context))
    return [...a.slice(0, -2), ...edge, ...split[j].slice(2)]
  })
  return bundle.add(innerReturn, result)
}
