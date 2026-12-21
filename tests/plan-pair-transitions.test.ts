import { expect, test } from "bun:test"
import { planPairTransitions } from "../lib/plan-pair-transitions"
import type { Channel } from "../lib/negotiate-surface-channels"

test("array pairs share an opposite carrier only when both legs can use it", () => {
  for (const surface of ["top", "bottom"]) {
    const layers = [surface, "inner1", surface === "top" ? "bottom" : "top"]
    const channels: Channel[] = ["P", "N", "DQ"].map((name, y) => ({
      connection: {
        name,
        pointsToConnect: [
          { x: 0, y, layer: surface },
          { x: 8, y, layer: surface },
        ],
      },
      carriers: [1, 2],
      maxLength: 12,
      allowDirect: true,
    }))
    const pairs = [
      { connectionNames: ["P", "N"] as [string, string], lengthTolerance: 0.1 },
    ]
    channels[0].carriers = [1]
    const restricted = structuredClone(channels)
    planPairTransitions({ pairs, channels, layers })
    expect(channels).toEqual(restricted)

    channels[0].carriers = [1, 2]
    planPairTransitions({ pairs, channels, layers })
    for (const channel of channels.slice(0, 2)) {
      expect(channel.carriers).toEqual([2])
      expect(channel.allowDirect).toBe(false)
    }
    expect(channels[2]).toEqual(restricted[2])
  }
})
