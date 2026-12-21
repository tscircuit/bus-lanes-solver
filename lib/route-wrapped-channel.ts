import type { PlacedBank } from "./nearby-banks"
import { escapeRows, type RoutedRow } from "./corner-rows"
import { extendFieldRow, type OffsetRun } from "./extend-field-row"
import { meanPoint } from "./route-site-row"
import { routePlannedRow } from "./route-planned-row"
import { withCopper } from "./reconnect-bank"
import { withCopper as reserveRows, freeEnd } from "./route-package-rows"
import type { WrappedChannel } from "./wrapped-channel"
import { turnClearance } from "./turned-bus-runs"
import type { SimpleRouteJson } from "./types"

// Run along the open edge of the trunk before turning toward a distant
// connector. A diagonal across this area would split the next package.
function* edgeRuns(
  { bank, sites }: RoutedRow,
  channel: WrappedChannel,
): Generator<OffsetRun> {
  const start = meanPoint(sites)
  const remote = bank.pins.map((p) => p.from)
  const sx = Math.sign(sites[1].x - sites[0].x)
  const sy = Math.sign(meanPoint(remote).y - start.y)
  if (!sx || !sy) return
  const radius = ((sites.length - 1) * bank.pitch) / 2
  const xs = remote.map((p) => sx * p.x)
  const end = Math.ceil((Math.min(...xs) + Math.max(...xs)) / 2 + radius)
  const rim = Math.round(
    sy * meanPoint(channel.inside.sites).y + 2 * bank.pitch,
  )
  const unit = Math.ceil(turnClearance(bank))
  const y = Math.floor(Math.min(...remote.map((p) => sy * p.y)) - 2 * radius)
  const a = sx * start.x,
    b = sy * start.y
  for (const offset of [0, 2, -2, 4, -4, 6, -6]) {
    for (let leg = unit; leg < rim - b - unit; leg += bank.pitch) {
      const x = a + rim - b - leg
      for (let cut = 2 * unit; cut < end - x - unit; cut += unit) {
        const high = y + offset * unit
        if (high <= rim + cut + unit) break
        const path = [
          start,
          { x: sx * a, y: sy * (b + leg) },
          { x: sx * x, y: sy * rim },
          { x: sx * (end - cut), y: sy * rim },
          { x: sx * end, y: sy * (rim + cut) },
          { x: sx * end, y: sy * high },
        ]
        yield {
          path,
          sign: -sx * sy,
          score: Math.abs(offset) * unit + (leg + cut) / 5,
        }
      }
    }
  }
}

export function* routeWrappedChannel(
  input: SimpleRouteJson,
  channel: WrappedChannel,
): Generator<void, PlacedBank[] | undefined> {
  const { inside, outside, branches } = channel
  const request = inside.bank.input
  const trunk = yield* freeEnd(inside, true)
  if (!trunk) return
  const placed = [{ request, plan: trunk }]
  const other = outside.bank.input
  const outer = yield* routePlannedRow(withCopper(other, placed), {
    ...outside,
    bend: true,
  })
  if (!outer) return
  placed.push({ request: other, plan: outer })
  const group = withCopper(
    {
      ...input,
      connections: branches.flatMap((r) => r.bank.input.connections),
    },
    placed,
  )
  const routes = yield* escapeRows({
    input: group,
    rows: branches,
    margin: 40 * inside.bank.pitch,
    layout: "shared",
  })
  if (!routes) return
  const [turn, ...straight] = routes
  for (const route of [...straight, turn]) {
    const view = reserveRows(
      route,
      placed.map((b) => b.plan),
      placed.flatMap((b) => b.request.connections),
    )
    if (!view) return
    const plan =
      route === turn
        ? yield* extendFieldRow({
            ...view,
            reserved: [],
            runs: edgeRuns(view, channel),
          })
        : yield* freeEnd(view, true)
    if (!plan) return
    placed.push({ request: route.bank.input, plan })
  }
  return placed
}
