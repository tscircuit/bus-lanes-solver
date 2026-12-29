import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { padExit } from "./project-bus-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { packageBank } from "./route-bus-bank"
import { finishBanks } from "./route-field-banks"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import { connectRows } from "./shared-port-rows"
import type { Point, SimpleRouteJson, Terminal } from "./types"

interface SharedField {
  inner: BankContext
  edge: BankContext
  along: keyof Point
}

function innerContacts(request: SimpleRouteJson): Terminal[] {
  return request.connections
    .map((c) => c.pointsToConnect[1])
    .filter((pad) =>
      request.obstacles.some(
        (o) =>
          o.layers.length === 1 &&
          o.width === o.height &&
          o.width > (request.minViaPadDiameter ?? 0.6) &&
          distance(o.center, pad) < 1e-6,
      ),
    )
}

// Select a pin field with a shared row of peripheral pads. An ordinary
// perimeter-only footprint has no inner contacts needing this escape.
export function sharedField(
  requests: SimpleRouteJson[],
): SharedField | undefined {
  for (const request of requests) {
    const pads = request.connections.map((c) => c.pointsToConnect[1])
    const ports = new Set(pads.map((p) => p.pcb_port_id))
    if (ports.has(undefined) || ports.size !== pads.length) continue
    const field = innerContacts(request)
    if (field.length < 3) continue
    const inner = packageBank(request)
    if (!inner) continue
    for (const other of requests) {
      if (other === request) continue
      const row = other.connections.map((c) => c.pointsToConnect[1])
      if (!row.some((p) => ports.has(p.pcb_port_id))) continue
      const exit = padExit(other, {
        connection: other.connections[0],
        terminal: row[0],
      })
      if (!exit) continue
      const along = exit.axis
      if (row.some((p) => Math.abs(p[along] - row[0][along]) > 1e-6)) continue
      const edge = packageBank(other)
      if (!edge || edge.width !== inner.width) continue
      const levels = field.map((p) => p[along])
      const low = Math.min(...levels),
        high = Math.max(...levels)
      if (!levels.some((d) => d > low + inner.pitch && d < high - inner.pitch))
        continue
      return { inner, edge, along }
    }
  }
}

function drillRow({
  bank,
  along,
  level,
  center,
}: {
  bank: BankContext
  along: keyof Point
  level: number
  center: number
}): Point[] {
  const across = along === "x" ? "y" : "x"
  const snap = (v: number) =>
    +(Math.round(v / bank.width) * bank.width).toFixed(6)
  return bank.pins.map((_, i) => {
    const point = { x: 0, y: 0 }
    point[along] = snap(level)
    point[across] = snap(center + (i - (bank.pins.length - 1) / 2) * bank.pitch)
    return point
  })
}

export function* routeSharedField({
  input,
  field,
}: {
  input: SimpleRouteJson
  field: SharedField
}): Generator<void, RepairedBusDogbones | undefined> {
  const { inner, edge, along } = field
  const across = along === "x" ? "y" : "x"
  const row = edge.pins.map((p) => p.to)
  const fieldPads = inner.pins.map((p) => p.to)
  const edgeCenter = meanPoint(row)
  const direction = Math.sign(
    meanPoint(inner.pins.map((p) => p.from))[along] - edgeCenter[along],
  )
  const levels = fieldPads.map((p) => direction * p[along])
  const near = Math.max(...levels)
  const inside = levels.filter((v) => near - v > inner.pitch)
  if (!inside.length) return
  const columns = fieldPads.map((p) => p[across])
  const center = (Math.max(...columns) + Math.min(...columns)) / 2
  // One trace and both clearance gaps must fit between neighboring drills.
  if (
    input.minViaPadDiameter === undefined ||
    input.defaultObstacleMargin === undefined
  )
    return
  const pitch = +(
    input.minViaPadDiameter +
    inner.width +
    2 * input.defaultObstacleMargin
  ).toFixed(6)
  if (pitch < inner.pitch || pitch < edge.pitch) return
  if (row.length < 2) return
  const padPitch = Math.abs(row[1][across] - row[0][across])
  if (!padPitch) return
  const pads: Terminal[] = []
  const indices: number[] = []
  for (const p of [...fieldPads, ...row]) {
    let index = pads.findIndex(
      (q) => q.pcb_port_id === p.pcb_port_id && distance(q, p) < 1e-6,
    )
    if (index === -1) index = pads.push(p) - 1
    indices.push(index)
  }
  const state = siteSearch({ input, pads, margin: 20 * pitch })
  if (!state) return
  const main = { ...inner, pitch }
  const branch = { ...edge, pitch }
  const sites = drillRow({
    bank: main,
    along,
    center,
    level: direction * (Math.max(...inside) + 2 * pitch),
  })
  for (const reach of [1.5, 2.5, 3.5, 4.5]) {
    const outside = drillRow({
      bank: branch,
      along,
      center: edgeCenter[across],
      level: edgeCenter[along] - direction * reach * padPitch,
    })
    const paths = yield* routeSites({
      state,
      sites: [...sites, ...outside],
      padIndices: indices,
      fromPads: false,
      trial: { passes: 110, conflicts: Infinity },
      expansions: 6750000,
    })
    if (!paths) continue
    const plans = yield* connectRows({
      rows: [
        { bank: main, sites },
        { bank: branch, sites: outside },
      ],
      paths,
    })
    if (!plans) continue
    const valid = finishBanks(input, plans)
    if (valid) return valid
  }
}
