import { ballFold } from "./folded-ball-rows"
import { returnChannel } from "./return-channel"
import { row, type RoutedRow } from "./corner-rows"
import { withCopper } from "./route-package-rows"
import { extendFieldRow } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import { linkOffsets } from "./offset-corridor"
import { wireRowEnd } from "./row-ends"
import { meanPoint } from "./route-site-row"

export function* routeFoldEnd(
  placed: PlacedBank[],
  end: RoutedRow,
): Generator<void, boolean> {
  const { bank, approaches: landing } = end
  const { pitch, pins } = bank
  const start = meanPoint(pins.map((p) => p.from))
  const radius = (pitch * (pins.length - 1)) / 2
  const step = pitch / 2
  const x = Math.ceil(start.x / step) * step
  const y = Math.floor((start.y - radius) / step) * step
  const margin = pitch * 40
  for (const side of [0, -1, 1]) {
    const sites = row(bank, "y", y, x + side * step - radius, pitch).sites
    const launch = yield* wireRowEnd({
      bank,
      sites,
      side: "from",
      margin,
      placed,
      fromPads: true,
      dense: false,
    })
    if (
      launch &&
      (yield* linkOffsets({ bank, placed, launch, landing, unit: pitch }))
    )
      return true
  }
  return false
}
export function* placeFold(
  main: BankContext,
  neighbor: BankContext,
): Generator<void, PlacedBank[] | undefined> {
  const fold = ballFold(main, neighbor)
  if (!fold) return
  const rows = yield* returnChannel(fold)
  if (!rows) return
  const placed: PlacedBank[] = []
  if (!(yield* routeFoldEnd(placed, rows[0]))) return
  const arm = withCopper(rows[1], [placed[0].plan], main.input.connections)
  if (!arm) return
  const plan = yield* extendFieldRow({ ...arm, reserved: [], bend: true })
  if (plan) placed.push({ request: neighbor.input, plan })
  else if (!(yield* routeFoldEnd(placed, rows[1]))) return
  return placed
}

import { reserveTappedCorner } from "./route-tapped-corner"
import { placeBank } from "./row-ends"
import { packageBank } from "./route-bus-bank"
import { landsOnBalls, finishBanks } from "./route-field-banks"
import type { SimpleRouteJson } from "./types"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"

export function* routeBallFold(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const balls = requests.filter(landsOnBalls)
  if (balls.length < 2) return
  const banks: BankContext[] = []
  for (const request of requests) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const [main, neighbor] = banks.filter((b) => balls.includes(b.input))
  const placed = yield* placeFold(main, neighbor)
  if (!placed) return
  const pending = banks.filter((b) => b !== main && b !== neighbor)
  yield* reserveTappedCorner(placed, pending)
  for (const bank of pending) {
    if (placed.some((p) => p.request === bank.input)) continue
    if (!(yield* placeBank(placed, bank))) return
  }
  return finishBanks(
    input,
    placed.map((p) => p.plan),
  )
}
