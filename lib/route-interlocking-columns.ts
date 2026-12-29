import { columnEscapes } from "./column-escapes"
import { interlockingColumns } from "./interlocking-columns"
import { withCopper, wireBank } from "./reconnect-bank"
import { withCopper as occupiedRow } from "./route-package-rows"
import type { RoutedRow } from "./corner-rows"
import { finishBanks, landsOnBalls } from "./route-field-banks"
import { packageBank } from "./route-bus-bank"
import { extendFieldRow } from "./extend-field-row"
import { spanPlan } from "./plan-bank"
import { linkOffsets } from "./offset-corridor"
import { siteSearch, routeSites, type SiteSearch } from "./route-site-row"
import type { PlacedBank } from "./nearby-banks"
import type { ConnectionName, SimpleRouteJson, Point, Trace } from "./types"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { BankContext } from "./find-via-rows"
import { VectorScene, fixedCopper } from "./vector-scene"

function connectorSearch(
  placed: PlacedBank[],
  { bank, approaches }: RoutedRow,
): SiteSearch | undefined {
  const input = withCopper(bank.input, placed)
  const escapes = approaches.map(
    (path, i): Trace => ({
      type: "pcb_trace",
      pcb_trace_id: `landing_${i}`,
      connection_name: bank.pins[i].connection.name,
      route: path.map(({ x, y }) => ({
        x,
        y,
        route_type: "wire",
        layer: "top",
        width: bank.width,
      })),
    }),
  )
  const owners = new Map<ConnectionName, number>()
  const pads = bank.pins.map(({ from, connection }, i) => {
    owners.set(connection.name, i + 1)
    return from
  })
  return siteSearch({
    input: { ...input, traces: [...input.traces!, ...escapes] },
    pads,
    margin: 60 * bank.pitch,
    owners,
  })
}

function* connectorPaths(
  state: SiteSearch,
  sites: Point[],
): Generator<void, Point[][] | undefined> {
  return yield* routeSites({
    state,
    sites,
    trial: { passes: 42, conflicts: Infinity, heuristic: 1.32 },
    expansions: 1150000,
  })
}

// Leave room between the return tracks for the smaller branch. Each
// candidate has to accept the whole row at the same distance.
function* returnSpan(
  placed: PlacedBank[],
  row: RoutedRow,
): Generator<void, number | undefined> {
  const { bank, sites, approaches } = row
  const state = connectorSearch(placed, row)
  if (!state) return
  const input = withCopper(bank.input, placed)
  const scene = new VectorScene(
    input,
    { name: "", pointsToConnect: [{ ...bank.pins[0].from, layer: "bottom" }] },
    bank.width,
    fixedCopper(input),
  )
  const step = bank.pitch / 2
  for (let span = 3 * sites.length + 2; span >= sites.length; span--) {
    const x = +(sites[0].x - span * step).toFixed(6)
    const paths = sites.map((p) => [{ x, y: p.y }, p])
    if (!paths.every((path) => scene.pathVisible(path))) continue
    const launch = yield* connectorPaths(
      state,
      paths.map((p) => p[0]),
    )
    if (!launch) continue
    const plan = wireBank({ bank, input, paths, launch, landing: approaches })
    if (!plan) continue
    placed.push({ plan, request: bank.input })
    return x
  }
}

function* crossReturn({
  placed,
  row,
  end,
}: {
  placed: PlacedBank[]
  row: RoutedRow
  end: number
}): Generator<void, boolean> {
  const { bank, sites, approaches } = row
  const state = connectorSearch(placed, row)
  if (!state) return false
  const { pitch } = bank
  const span = (sites.length - 1) * pitch
  for (let col = 0; col < sites.length; col++) {
    const x = +(end - 3 * span + col * pitch).toFixed(6)
    for (let j = 0; j < 8; j++) {
      const y = sites.at(-1)!.y + bank.pitch / 2 + 2 * j * span
      const launch = yield* connectorPaths(
        state,
        sites.map((_, i) => ({ x, y: +(y + i * pitch).toFixed(6) })),
      )
      if (!launch) continue
      if (
        yield* linkOffsets({
          bank,
          launch,
          landing: approaches,
          placed,
          unit: pitch,
        })
      )
        return true
    }
  }
  return false
}

export function* routeInterlockingColumns({
  input,
  requests,
  original,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
  original: PlacedBank[]
}): Generator<void, RepairedBusDogbones | undefined> {
  const banks: BankContext[] = []
  for (const request of requests.filter(landsOnBalls)) {
    const bank = packageBank(request)
    if (!bank) return
    banks.push(bank)
  }
  const field = interlockingColumns(banks)
  if (!field) return
  const rows = yield* columnEscapes(field)
  if (!rows) return
  const group = new Set(banks.map((b) => b.input))
  const placed = original.slice()
  for (const request of requests) {
    if (group.has(request) || placed.some((p) => p.request === request))
      continue
    const pending = withCopper(request, placed)
    const plan =
      (yield* spanPlan(pending, "local")) ??
      (yield* spanPlan(pending, "fromVia"))
    if (!plan) return
    placed.push({ request, plan })
  }
  const fixed = placed.filter((p) => !group.has(p.request))
  for (const [i, row] of rows.slice(0, 2).entries()) {
    const current = occupiedRow(
      row,
      fixed.map((b) => b.plan),
      fixed.flatMap((b) => b.request.connections),
    )
    if (!current) return
    const reserved = rows.slice(i + 1).flatMap((r) => r.sites)
    const plan = yield* extendFieldRow({ ...current, bend: true, reserved })
    if (!plan) return
    fixed.push({ request: row.bank.input, plan })
  }
  const end = yield* returnSpan(fixed, rows[2])
  if (
    end === undefined ||
    !(yield* crossReturn({ placed: fixed, row: rows[3], end }))
  )
    return
  return finishBanks(
    input,
    fixed.map((b) => b.plan),
  )
}
