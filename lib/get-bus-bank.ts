import type { Connection, Terminal } from "./types"

type Axis = "x" | "y"

export interface BusBank {
  along: Axis
  across: Axis
  pins: { connection: Connection; from: Terminal; to: Terminal }[]
}

function pinsInRow({
  connections,
  origin,
  along,
}: {
  connections: Connection[]
  origin: Terminal
  along: Axis
}): BusBank | undefined {
  const across = along === "x" ? "y" : "x"
  const pins: BusBank["pins"] = []
  for (const connection of connections) {
    const [a, b] = connection.pointsToConnect
    if (Math.abs(a[along] - b[along]) < 1e-6) return
    if (a.layer === origin.layer && Math.abs(a[along] - origin[along]) < 1e-6)
      pins.push({ connection, from: a, to: b })
    else if (
      b.layer === origin.layer &&
      Math.abs(b[along] - origin[along]) < 1e-6
    )
      pins.push({ connection, from: b, to: a })
    else return
  }
  pins.sort((a, b) => a.from[across] - b.from[across])
  if (
    pins.some(
      (p, i) => i > 0 && p.from[across] - pins[i - 1].from[across] < 1e-6,
    )
  )
    return
  return { along, across, pins }
}

/** A physical row on one layer supplies a lane order. A skew constraint
 * joining arbitrary balls of a BGA does not. Coordinates are in board mm. */
export function getBusBank(connections: Connection[]): BusBank | undefined {
  if (
    connections.length < 2 ||
    connections.some((c) => c.pointsToConnect.length !== 2)
  )
    return
  for (const along of ["x", "y"] as const) {
    for (const origin of connections[0].pointsToConnect) {
      const bank = pinsInRow({ connections, origin, along })
      if (bank) return bank
    }
  }
}
