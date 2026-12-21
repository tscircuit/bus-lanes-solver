import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import { planBank, spanPlan } from "./plan-bank"
import { withCopper, wireBank } from "./reconnect-bank"
import { routeSites, siteSearch } from "./route-site-row"
import type { ConnectionName, Point } from "./types"

export function* placeBank(
  placed: PlacedBank[],
  bank: BankContext,
): Generator<void, boolean> {
  const request = bank.input
  const input = withCopper(request, placed)
  const plan =
    (yield* planBank({ input, reserveBanks: true, bounded: true })) ??
    (yield* spanPlan(input, "local")) ??
    (yield* spanPlan(input, "fromVia"))
  if (!plan) return false
  placed.push({ request, plan })
  return true
}

export interface WiredRow {
  bank: BankContext
  paths: Point[][]
  launch: Point[][]
}

export function placeRow({
  placed,
  row,
  landing,
}: {
  placed: PlacedBank[]
  row: WiredRow
  landing: Point[][]
}): boolean {
  const request = row.bank.input
  const plan = wireBank({ ...row, input: withCopper(request, placed), landing })
  if (!plan) return false
  placed.push({ request, plan })
  return true
}

// The two via rows need not be near each other. Search each end in
// its own local window and check the assembled copper on both layers.
export function* wireRowEnd({
  placed,
  bank,
  sites,
  side,
  margin,
  fromPads = false,
  dense = true,
}: {
  placed: PlacedBank[]
  bank: BankContext
  sites: Point[]
  side: "from" | "to"
  margin: number
  fromPads?: boolean
  dense?: boolean
}): Generator<void, Point[][] | undefined> {
  const input = withCopper(bank.input, placed)
  const owners = new Map<ConnectionName, number>()
  const pads = bank.pins.map((p, i) => {
    owners.set(p.connection.name, i + 1)
    return p[side]
  })
  const state = siteSearch({ input, pads, margin, owners })
  if (!state) return
  return yield* routeSites({
    state,
    sites,
    trial: { passes: 50, dense, conflicts: Infinity },
    fromPads,
    expansions: 1150000,
  })
}
