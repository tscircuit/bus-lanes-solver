import { getComponentPad } from "./get-component-pad"
import type { SimpleRouteJson } from "./types"

/** Via land diameter, in mm, for a board that sets no via size. */
const DEFAULT_VIA_DIAMETER_MM = 0.6

/** Sizes closer than this, in mm, are the same. */
const PAD_SIZE_TOLERANCE_MM = 1e-6

/**
 * True when the board allows vias in pads and every pad this request routes
 * from can hold the via land without growing. A package whose pads are
 * smaller than the land still gets its vias between the pads, so its request
 * is routed like one on a board without via-in-pad.
 */
export function requestDrillsItsPads(input: SimpleRouteJson): boolean {
  if (input.allowViaInPad !== true) return false
  const viaDiameter = input.minViaPadDiameter ?? DEFAULT_VIA_DIAMETER_MM
  return input.connections.every((connection) =>
    connection.pointsToConnect.every((point) => {
      const pad = getComponentPad({ input, connection, point })
      return (
        !pad ||
        Math.min(pad.width, pad.height) >= viaDiameter - PAD_SIZE_TOLERANCE_MM
      )
    }),
  )
}
