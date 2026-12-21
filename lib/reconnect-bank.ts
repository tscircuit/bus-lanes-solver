import { assembleBank, sharedPadTraces } from "./assemble-bank"
import type { BankContext } from "./find-via-rows"
import type { PlacedBank } from "./nearby-banks"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { routeSites, siteSearch } from "./route-site-row"
import type { SimpleRouteJson, Point, ConnectionName } from "./types"

export function withCopper(
  request: SimpleRouteJson,
  placed: PlacedBank[],
): SimpleRouteJson {
  const traces = sharedPadTraces({
    request,
    connections: placed.flatMap((b) => b.request.connections),
    traces: placed.flatMap((b) => [...b.plan.traces, ...b.plan.escapes]),
  })
  return { ...request, traces }
}

// Reopen the surface escapes without moving the core of a bank. Work
// in connection order even when the original solver started at the far end.
export function carriers(
  bank: BankContext,
  plan: RepairedBusDogbones,
): Point[][] {
  return bank.pins.map(({ connection }) =>
    plan.traces
      .find((t) => t.connection_name === connection.name)!
      .route.map(({ x, y }) => ({ x, y })),
  )
}

export function wireBank({
  input,
  bank,
  paths,
  launch,
  landing,
}: {
  input: SimpleRouteJson
  bank: BankContext
  paths: Point[][]
  launch: Point[][]
  landing: Point[][]
}): RepairedBusDogbones | undefined {
  return assembleBank({
    input,
    surface: "top",
    bank: bank.pins.map((p, i) => ({
      ...p,
      carrier: paths[i],
      launch: launch[i],
      landing: landing[i],
    })),
  })
}

export function* reconnectBank({
  input,
  bank,
  paths,
}: {
  input: SimpleRouteJson
  bank: BankContext
  paths: Point[][]
}): Generator<void, RepairedBusDogbones | undefined> {
  const { pins, pitch } = bank
  const owners = new Map<ConnectionName, number>()
  const pads = pins.flatMap(({ from, to, connection }, i) => {
    owners.set(connection.name, 2 * i + 2)
    return [from, to]
  })
  const state = siteSearch({ input, pads, owners, margin: 40 * pitch })
  if (!state) return
  const sites = paths.flatMap((c) => [c[0], c.at(-1)!])
  const ends = yield* routeSites({
    state,
    sites,
    trial: { passes: 55, dense: true, conflicts: Infinity },
    expansions: 1_100_000,
  })
  if (!ends) return
  return wireBank({
    input,
    bank,
    paths,
    launch: ends.filter((_, i) => i % 2 === 0),
    landing: ends.filter((_, i) => i % 2 === 1),
  })
}
