import { offsetPath } from "./coupled-pair-routing"
import { packageApproachRegions, pointInBox } from "./package-approach-regions"
import { fixedCopper, VectorScene } from "./vector-scene"
import type { Point, SimpleRouteJson } from "./types"

/** Straight coupled corridors in board-world millimetres (+X right, +Y up).
 * Only axis-aligned package pairs are eligible. Points use the board frame;
 * forward/normal are unit directions. Fixed copper is never moved.
 */
export function nativeGroupCenterlines(
  input: SimpleRouteJson,
  options: {
    packageRegions?: ReturnType<typeof packageApproachRegions>
    preferLateralDoglegs?: boolean
    allowReversedRails?: boolean
  } = {},
) {
  const { packageRegions } = options
  const pair = input.differentialPairs![0]
  const connections = pair.connectionNames.map(
    (name) => input.connections.find((c) => c.name === name)!,
  )
  const width = input.minTraceWidth
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const halfPitch = (width + (pair.traceGap ?? clearance)) / 2
  const regions =
    packageRegions ??
    packageApproachRegions(
      input,
      width + (pair.traceGap ?? clearance) / 2 + clearance,
    )
  const source = regions.find((r) =>
    pointInBox(connections[0].pointsToConnect[0], r.pads),
  )!
  const target = regions.find((r) =>
    pointInBox(connections[0].pointsToConnect[1], r.pads),
  )!
  const center = (box: SimpleRouteJson["bounds"]) => ({
    x: (box.minX + box.maxX) / 2,
    y: (box.minY + box.maxY) / 2,
  })
  const a = center(source.pads),
    b = center(target.pads)
  const distance = Math.hypot(b.x - a.x, b.y - a.y)
  const forward = { x: (b.x - a.x) / distance, y: (b.y - a.y) / distance }
  if (Math.abs(forward.x) > 1e-8 && Math.abs(forward.y) > 1e-8)
    return [undefined]
  const normal = { x: -forward.y, y: forward.x }
  const project = (point: Point, direction: Point) =>
    point.x * direction.x + point.y * direction.y
  const span = (box: SimpleRouteJson["bounds"], direction: Point) =>
    [box.minX, box.maxX].flatMap((x) =>
      [box.minY, box.maxY].map((y) => project({ x, y }, direction)),
    )
  const step = width
  const out =
    Math.floor(
      (Math.max(...span(source.copper, forward)) - 0.3 * step) / step,
    ) * step
  const incoming =
    Math.ceil((Math.min(...span(target.copper, forward)) + 0.3 * step) / step) *
    step
  const lower =
    Math.max(
      Math.min(...span(source.copper, normal)),
      Math.min(...span(target.copper, normal)),
    ) +
    3 * width
  const upper =
    Math.min(
      Math.max(...span(source.copper, normal)),
      Math.max(...span(target.copper, normal)),
    ) -
    3 * width
  const point = (u: number, v: number) => ({
    x: normal.x * u + forward.x * v,
    y: normal.y * u + forward.y * v,
  })
  const fixed = fixedCopper(input)
  const scenes = connections.map(
    (c) =>
      new VectorScene(
        input,
        {
          ...c,
          pointsToConnect: c.pointsToConnect.map((p) => ({
            ...p,
            layer: input.allowedLayers![0],
          })),
        },
        width,
        fixed,
      ),
  )
  const preferred =
    connections
      .flatMap((c) => c.pointsToConnect)
      .reduce((sum, p) => sum + project(p, normal), 0) / 4
  const candidates: number[] = []
  for (let u = Math.ceil(lower / step) * step; u < upper; u += step) {
    u = Number(u.toFixed(6))
    if (
      (options.allowReversedRails ? [1, -1] : [1]).some((order) =>
        scenes.every((scene, rail) =>
          scene.visible(
            point(u + order * (rail ? halfPitch : -halfPitch), out),
            point(u + order * (rail ? halfPitch : -halfPitch), incoming),
          ),
        ),
      )
    )
      candidates.push(u)
  }
  candidates.sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
  const sourceLateral =
    connections.reduce(
      (sum, c) => sum + project(c.pointsToConnect[0], normal),
      0,
    ) / 2
  const targetLateral =
    connections.reduce(
      (sum, c) => sum + project(c.pointsToConnect[1], normal),
      0,
    ) / 2
  const selected: Point[][][] = []
  const add = (path: Point[]) => {
    if (
      (options.allowReversedRails ? [1, -1] : [1]).some((order) =>
        scenes.every((scene, rail) => {
          const route = offsetPath(path, order * (rail ? 1 : -1) * halfPitch)
          return (
            (pair.maxUncoupledLength === undefined ||
              (pointInBox(route[0], source.copper) &&
                pointInBox(route.at(-1)!, target.copper))) &&
            scene.pathVisible(route)
          )
        }),
      )
    )
      selected.push([path])
  }
  // A short package gap may still carry a coupled lateral dogleg. Keep the
  // handoffs near their actual pin rows instead of making both independent
  // package approaches traverse the entire lateral displacement.
  const sourceU = Math.round(sourceLateral / step) * step
  const targetU = Math.round(targetLateral / step) * step
  const gap = incoming - out
  const stem = 8 * width
  for (const shift of [0, 2, -2, 4, -4, 6, -6]) {
    const shiftedSource = sourceU + shift * width
    const lateral = targetU - shiftedSource
    if (gap <= 4 * width || Math.abs(lateral) <= step) continue
    const lead = Math.min(stem, gap / 4)
    const bend = Math.min(Math.abs(lateral) / 2, (gap - 2 * lead) / 2)
    const direction = Math.sign(lateral)
    add([
      point(shiftedSource, out),
      point(shiftedSource, out + lead),
      point(shiftedSource + direction * bend, out + lead + bend),
      point(targetU - direction * bend, incoming - lead - bend),
      point(targetU, incoming - lead),
      point(targetU, incoming),
    ])
  }
  const lateralDoglegs = selected.splice(0)
  for (const u of candidates.filter((_, i) => i % 4 === 0).slice(0, 12)) {
    add([point(u, out), point(u, incoming)])
    // Keep a paired handoff near its native pin column when earlier groups
    // obstruct a long cross-package approach to the centered backbone.
    const sourceU = Math.round(sourceLateral / step) * step
    const sourceShift = Math.abs(sourceU - u)
    if (sourceShift > step && incoming - out > sourceShift + 2 * stem)
      add([
        point(sourceU, out),
        point(sourceU, out + stem),
        point(u, out + stem + sourceShift),
        point(u, incoming),
      ])
    const targetU = Math.round(targetLateral / step) * step
    const targetShift = Math.abs(targetU - u)
    if (targetShift > step && incoming - out > targetShift + 2 * stem)
      add([
        point(u, out),
        point(u, incoming - stem - targetShift),
        point(targetU, incoming - stem),
        point(targetU, incoming),
      ])
  }
  return [
    undefined,
    ...(options.preferLateralDoglegs
      ? [...lateralDoglegs, ...selected]
      : [...selected, ...lateralDoglegs]),
  ]
}
