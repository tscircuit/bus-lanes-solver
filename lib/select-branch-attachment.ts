import { effectiveCarrierLayers } from "./effective-carrier-layers"
import { distance, length } from "./geometry"
import { GridVisibilitySearch } from "./grid-visibility"
import type { Connection, SimpleRouteJson, Terminal } from "./types"
import { type Copper, fixedCopper, VectorScene } from "./vector-scene"

/** Compare reachable branch paths before committing a branch to a trunk via.
 * The surface-reachable via is kept unless the nearest trunk via is reachable
 * on another carrier layer by a path that, plus the trunk run between the two
 * vias, is still shorter than the surface path. Lengths are board-world mm. */
export function* selectBranchAttachment({
  input,
  connection,
  terminal,
  attachments,
}: {
  input: SimpleRouteJson
  connection: Connection
  terminal: Terminal
  attachments: Terminal[]
}): Generator<void, Terminal> {
  const preferred = attachments[0]
  if (!preferred) throw Error("No routed copper for a multi-terminal branch")
  const carrierLayers = effectiveCarrierLayers(input, connection)
  const candidates = attachments.filter((attachment) =>
    attachment.layers?.some(
      (layer) => layer !== terminal.layer && carrierLayers.includes(layer),
    ),
  )
  if (candidates.length < 2 || !candidates.includes(preferred)) return preferred

  const width =
    input.buses?.find((bus) => bus.connectionNames.includes(connection.name))
      ?.traceWidth ??
    connection.nominalTraceWidth ??
    connection.width ??
    input.minTraceWidth
  const copper = fixedCopper(input)
  const surface = yield* searchBranchPath({
    input,
    connection,
    width,
    copper,
    start: terminal,
    ends: candidates,
  })
  // A surface search only ranks anchors; the full router can use other layers.
  if (!surface) return preferred
  const surfaceAttachment = candidates.find(
    (point) => distance(point, surface.end) < 1e-8,
  )
  if (!surfaceAttachment)
    throw Error("Completed branch search lost its attachment")
  if (surfaceAttachment === preferred) return preferred

  // Reaching the nearest via elsewhere must beat the surface detour even when
  // charged for the trunk copper between the two vias.
  const trunkRunMm = distance(preferred, surfaceAttachment)
  const maxLengthMm = surface.pathLengthMm - trunkRunMm
  if (maxLengthMm <= 0) return surfaceAttachment
  for (const layer of carrierLayers) {
    if (layer === terminal.layer || !preferred.layers?.includes(layer)) continue
    const inner = yield* searchBranchPath({
      input,
      connection,
      width,
      copper,
      start: { ...terminal, layer },
      ends: [{ ...preferred, layer }],
      maxLengthMm,
    })
    if (inner && inner.pathLengthMm < maxLengthMm) return preferred
  }
  return surfaceAttachment
}

function* searchBranchPath({
  input,
  connection,
  width,
  copper,
  start,
  ends,
  maxLengthMm,
}: {
  input: SimpleRouteJson
  connection: Connection
  width: number
  copper: Copper[]
  start: Terminal
  ends: Terminal[]
  maxLengthMm?: number
}): Generator<void, { end: Terminal; pathLengthMm: number } | undefined> {
  const target = ends[0]
  if (!target) return undefined
  const scene = new VectorScene(
    input,
    { ...connection, pointsToConnect: [start, target] },
    width,
    copper,
  )
  const search = new GridVisibilitySearch(
    scene,
    start,
    target,
    [],
    0,
    undefined,
    {
      ends,
      allTerminalAttachments: true,
      checkReachability: true,
      maxLength: maxLengthMm,
    },
  )
  try {
    while (!search.solved && !search.failed) {
      search.step()
      yield
    }
    if (!search.solved) return undefined
    const end = search.result.at(-1)
    if (!end) throw Error("Completed branch search has no endpoint")
    return {
      end: { ...start, x: end.x, y: end.y },
      pathLengthMm: length(search.result),
    }
  } finally {
    search.cancel()
  }
}
