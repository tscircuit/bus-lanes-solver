import { sharedPadTraces } from "./assemble-bank"
import { extendFieldRow, connectRuns } from "./extend-field-row"
import { columnRows } from "./column-rows"
import { perimeterRows } from "./perimeter-rows"
import { opposedLeads, type EndGroup } from "./opposed-leads"
import { escapeRows, expandRows, type RoutedRow } from "./corner-rows"
import { landsOnBalls, finishBanks } from "./route-field-banks"
import { packageBank } from "./route-bus-bank"
import { searchFreeRow } from "./search-free-row"
import { VectorScene } from "./vector-scene"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { SimpleRouteJson } from "./types"

function stretchColumns(rows: RoutedRow[]): RoutedRow[] | undefined {
  const [, direct, reverse, rim] = rows
  const { pitch, width } = reverse.bank
  const sx = Math.sign(rim.sites[0].x - direct.sites[0].x)
  const sy = Math.sign(direct.sites[1].y - direct.sites[0].y)
  const dx = sx * reverse.sites.length * pitch
  const x = rim.sites[0].x - sx * (pitch / 2 - width)
  const y = (reverse.sites.at(-1)!.y + rim.sites.at(-1)!.y) / 2 - sy * width
  const shifted = expandRows(rows, "x", x, dx)
  if (!shifted) return
  return expandRows(shifted, "y", y, sy * Math.abs(dx))
}

export function* freeEnd(
  { bank, sites, approaches }: RoutedRow,
  compact: boolean | "extended" = false,
): Generator<void, RepairedBusDogbones | undefined> {
  const scene = new VectorScene(
    bank.input,
    { name: "", pointsToConnect: [{ ...bank.pins[0].from, layer: "bottom" }] },
    bank.width,
    bank.copper,
  )
  for (const scale of [1, 0.5, 0.25]) {
    const runs = yield* searchFreeRow({ bank, sites }, scale, scene, compact)
    if (!runs.length) continue
    const plan = yield* connectRuns({
      bank,
      approaches,
      scene,
      runs,
      limit: 32,
    })
    if (plan) return plan
  }
}

export function* routePackageRows(
  input: SimpleRouteJson,
  requests: SimpleRouteJson[],
): Generator<void, RepairedBusDogbones | undefined> {
  const split = opposedLeads(requests)
  if (!split) return
  const remaining = new Set(requests)
  const plans: RepairedBusDogbones[] = []
  const connections: SimpleRouteJson["connections"] = []
  const deferred: RoutedRow[] = []
  for (const layout of ["opposed", "perimeter", "columns"] as const) {
    if (!remaining.size) break
    let group: EndGroup | undefined = split
    const others = Array.from(remaining)
    if (layout === "perimeter") {
      group = perimeterRows(others)
    }
    if (layout === "columns") {
      group = columnRows(others.filter(landsOnBalls))
    }
    if (!group) continue
    const { rows } = group
    let placed = yield* escapeRows({
      input,
      rows,
      margin: 40 * (input.minViaPadDiameter! + input.defaultObstacleMargin!),
      layout,
    })
    if (!placed) return
    if (layout === "columns") placed = stretchColumns(placed)
    if (!placed) return
    for (const row of rows) if (!remaining.delete(row.bank.input)) return
    deferred.push(...group.deferred.map((r) => placed![rows.indexOf(r)]))
    for (const primary of group.primary) {
      const r = placed[rows.indexOf(primary)]
      const reserved = placed.filter((p) => p !== r).flatMap((p) => p.sites)
      const row = withCopper(r, plans, connections)
      if (!row) return
      const plan = yield* extendFieldRow({
        ...row,
        reserved,
        bend: row.sites.length < 10,
      })
      if (!plan) return
      plans.push(plan)
      connections.push(...r.bank.input.connections)
    }
  }
  if (remaining.size) return
  for (const r of deferred.sort((a, b) => b.sites.length - a.sites.length)) {
    const row = withCopper(r, plans, connections)
    if (!row) return
    const plan = yield* freeEnd(row)
    if (!plan) return
    plans.push(plan)
    connections.push(...r.bank.input.connections)
  }
  return finishBanks(input, plans)
}
export function withCopper(
  row: RoutedRow,
  plans: RepairedBusDogbones[],
  connections: SimpleRouteJson["connections"],
): RoutedRow | undefined {
  const request = row.bank.input
  const traces = sharedPadTraces({
    request,
    connections,
    traces: plans.flatMap((p) => [...p.traces, ...p.escapes]),
  })
  const context = packageBank({ ...request, traces })
  if (!context) return
  return { ...row, bank: { ...context, pitch: row.bank.pitch } }
}
