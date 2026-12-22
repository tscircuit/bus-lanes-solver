import type { Channel } from "./negotiate-surface-channels"
import type { SimpleRouteJson } from "./types"

/** In a dense through-hole escape, put both legs on the same carrier.
 * With both endpoints on one surface, going to the opposite surface uses
 * the full barrel on each side and leaves no unused via stub. A shortcut
 * taken by only one leg would unbalance the pair by two barrel lengths. */
export function planPairTransitions({
  pairs,
  channels,
  layers,
}: {
  pairs: SimpleRouteJson["differentialPairs"]
  channels: Channel[]
  layers: string[]
}): void {
  if (!pairs?.length) return
  const byName = new Map(channels.map((c) => [c.connection.name, c]))
  for (const {
    connectionNames: [positive, negative],
  } of pairs) {
    const p = byName.get(positive)
    const n = byName.get(negative)
    if (!p || !n) continue
    const pads = [
      ...p.connection.pointsToConnect,
      ...n.connection.pointsToConnect,
    ]
    const surface = pads[0].layer
    if (surface !== "top" && surface !== "bottom") continue
    if (pads.some((pad) => pad.layer !== surface)) continue
    const other = layers.indexOf(surface === "top" ? "bottom" : "top")
    if (!p.carriers.includes(other) || !n.carriers.includes(other)) continue
    for (const channel of [p, n]) {
      channel.allowDirect = false
      channel.carriers = [other]
    }
  }
}
