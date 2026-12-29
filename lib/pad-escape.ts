import { applyToPoint } from "transformation-matrix"
import { expandedSignalSites } from "./expanded-signal-sites"
import { GridVisibilitySearch } from "./grid-visibility"
import { packageApproachRegions } from "./package-approach-regions"
import { getPackagePadFrame } from "./package-pad-frame"
import type {
  Connection,
  Obstacle,
  PcbPortId,
  SimpleRouteJson,
  Terminal,
} from "./types"
import { VectorScene, fixedCopper } from "./vector-scene"

type NativePad = Obstacle & {
  circuitJsonMetadata?: { pcb_port_id?: PcbPortId }
}

/** How a pad can still be reached: through a native expanded site (including
 * an existing target-layer handoff), or by leaving its package's pad field on
 * its own layer. `null` means neither. */
export type PadEscape = "via_site" | "surface_exit" | null

/** What one pad of a not-yet-routed connection can still do beside the copper
 * in `input`. Uses the solver's own site and visibility searches; the surface
 * search runs only when no via site is left. Board coordinates in mm, +X
 * right, +Y up. */
export function getPadEscape(params: {
  input: SimpleRouteJson
  connection: Connection
  end: number
  viaTargetLayer: Terminal["layer"]
}): PadEscape {
  const { input, connection, end, viaTargetLayer } = params
  const start = connection.pointsToConnect[end]
  if (!start) throw Error(connection.name + " has no terminal " + end)
  const pcbPortId = start.pcb_port_id
  if (!pcbPortId) throw Error(`${connection.name} end ${end} has no pcb port`)
  // The production site generator searches its first two terminals. Put the
  // requested native terminal first, retaining every other terminal and its
  // metadata, so this oracle can inspect any endpoint of a multi-terminal net.
  const selectedConnection = {
    ...connection,
    pointsToConnect: [
      start,
      ...connection.pointsToConnect.filter((_, index) => index !== end),
    ],
  }
  const sites = expandedSignalSites({
    input: { ...input, connections: [selectedConnection] },
    connection: selectedConnection,
    targetLayer: viaTargetLayer,
    allowPadEdgeSites: true,
  })
  let siteStep = sites.next()
  while (!siteStep.done) siteStep = sites.next()
  if (siteStep.value[0].length > 0) return "via_site"

  const pads: NativePad[] = input.obstacles.filter((pad) => pad.componentId)
  const pad = pads.find(
    (candidate) => candidate.circuitJsonMetadata?.pcb_port_id === pcbPortId,
  )
  if (!pad) throw Error(`No native pad for ${pcbPortId}`)
  const componentIds = [
    ...new Set(pads.map((candidate) => candidate.componentId)),
  ]
  const { field, boardToPackage, packageToBoard } = getPackagePadFrame(
    pads.filter((candidate) => candidate.componentId === pad.componentId),
    packageApproachRegions(input, 0)[componentIds.indexOf(pad.componentId)]
      .pads,
  )
  const width = input.minTraceWidth
  const clearance =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  const extension = (input.minViaPadDiameter ?? 0.6) / 2 + width / 2 + clearance
  const padCenterInPackage = applyToPoint(boardToPackage, pad.center)
  const copper = fixedCopper(input)
  // Search on the package's own grid, centred on this pad: its lines run
  // through pad centres and the channels halfway between them, so a channel
  // only one trace wide is seen.
  const pitch = Math.min(
    ...pads
      .filter((other) => other.componentId === pad.componentId && other !== pad)
      .map((other) =>
        Math.hypot(
          other.center.x - pad.center.x,
          other.center.y - pad.center.y,
        ),
      ),
  )
  const step = Number.isFinite(pitch)
    ? pitch / 2 / Math.ceil(pitch / width)
    : width / 2
  const halfSize =
    (Math.ceil(
      (Math.max(
        padCenterInPackage.x - field.minX,
        field.maxX - padCenterInPackage.x,
        padCenterInPackage.y - field.minY,
        field.maxY - padCenterInPackage.y,
      ) +
        extension) /
        step,
    ) +
      2) *
    step
  const bounds = {
    minX: pad.center.x - halfSize,
    maxX: pad.center.x + halfSize,
    minY: pad.center.y - halfSize,
    maxY: pad.center.y + halfSize,
  }
  for (const exitInPackage of [
    { x: field.minX - extension, y: padCenterInPackage.y },
    { x: field.maxX + extension, y: padCenterInPackage.y },
    { x: padCenterInPackage.x, y: field.minY - extension },
    { x: padCenterInPackage.x, y: field.maxY + extension },
  ]) {
    const exit = {
      ...applyToPoint(packageToBoard, exitInPackage),
      layer: start.layer,
    }
    const search = new GridVisibilitySearch(
      new VectorScene(
        input,
        { ...connection, pointsToConnect: [start, exit] },
        width,
        copper,
      ),
      start,
      exit,
      [],
      0,
      undefined,
      { step, bounds },
    )
    while (!search.solved && !search.failed) search.step()
    if (search.solved) return "surface_exit"
  }
  return null
}
