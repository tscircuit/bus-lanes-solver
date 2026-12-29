import { expect, test } from "bun:test"
import { getEscapeSiteReservations } from "../lib/escape-site-reservations"
import type { SimpleRouteJson } from "../lib/types"

test("Glider's pending RAM reset pad keeps a nearby escape", async () => {
  const input: SimpleRouteJson = await Bun.file(
    new URL("./fixtures/glider-native-ddr.srj.json", import.meta.url),
  ).json()
  const resetPad = input.obstacles.find(
    (pad) => pad.connectedTo[0] === "pcb_smtpad_91",
  )!
  const reservations = getEscapeSiteReservations(input)

  // The recorded RAM has a 0.8 mm ball pitch.
  expect(
    reservations.some(
      (reservation) =>
        reservation.connectedTo.includes("pcb_port_91") &&
        Math.hypot(
          reservation.center.x - resetPad.center.x,
          reservation.center.y - resetPad.center.y,
        ) < 0.8,
    ),
  ).toBe(true)
})
