import type { Connection, Terminal } from "./types"

type Axis = "x" | "y"

export interface BusBank {
  along: Axis
  across: Axis
  pins: { connection: Connection; from: Terminal; to: Terminal }[]
}

/** A row supplies a physical lane order. A skew constraint joining arbitrary
 * balls of a BGA does not. Detect the row independently of routing success. */
export function getBusBank(connections: Connection[]): BusBank | undefined {
  if (
    connections.length < 2 ||
    connections.some((c) => c.pointsToConnect.length !== 2)
  )
    return
  for (const along of ["x", "y"] as const) {
    const across = along === "x" ? "y" : "x"
    for (const origin of connections[0].pointsToConnect) {
      const pins: BusBank["pins"] = []
      for (const connection of connections) {
        const [a, b] = connection.pointsToConnect
        if (a[along] === b[along]) break
        if (a[along] === origin[along])
          pins.push({ connection, from: a, to: b })
        else if (b[along] === origin[along])
          pins.push({ connection, from: b, to: a })
        else break
      }
      if (pins.length !== connections.length) continue
      pins.sort((a, b) => a.from[across] - b.from[across])
      if (
        pins.some(
          (p, i) => i > 0 && p.from[across] === pins[i - 1].from[across],
        )
      )
        continue
      return { along, across, pins }
    }
  }
}
