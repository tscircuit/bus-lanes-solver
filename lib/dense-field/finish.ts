import { toGrid, toBoard } from "./field"
import type { BallField, BankContext, PlacedBank } from "./model"
import { withCopper, reconnectBank } from "../reconnect-bank"

export function* finishOuterBank(
  { placed, b }: { placed: PlacedBank[]; b: BankContext },
  context: BallField,
): Generator<void, true | undefined> {
  const { unit } = context

  const input = withCopper(b.input, placed)
  const pads = placed
    .flatMap((p) => p.request.connections.map((c) => c.pointsToConnect.at(-1)!))
    .filter(
      (q) =>
        Math.abs(b.pins[0].to.x - q.x) < 8 &&
        Math.abs(b.pins[0].to.y - q.y) < 8,
    )
  const box = pads.map((item) => toGrid(item, context))
  const top = Math.ceil(Math.max(...box.map((p) => p[1])))
  const right = Math.max(...box.map((p) => p[0]))
  const left = Math.min(...box.map((p) => p[0]))
  const cx = Math.floor(left) - 2 * b.pins.length
  const reach = 2 * Math.ceil((right - left) / 2)
  const n = b.pins.length
  const gap = b.pitch / unit
  for (const mult of [1.5, 2, 1]) {
    const step = gap * mult
    const y = top + reach + n * step + 4
    const margin = Math.ceil(reach / 2) + n * step + 1

    for (let d = 0; d < 8; d++) {
      const paths = b.pins.map((_, i) => [
        toBoard([cx - margin - d - 0.5, y - i * step], context),
        toBoard([cx + margin + d - 0.5, y - i * step], context),
      ])
      const plan = yield* reconnectBank({ input, bank: b, paths })
      if (!plan) continue
      placed.push({ request: b.input, plan })
      return true
    }
  }
}
