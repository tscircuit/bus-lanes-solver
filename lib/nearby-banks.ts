import { distance, length, pointSegmentDistanceToPoints } from "./geometry"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { PcbPortId, Terminal, SimpleRouteJson } from "./types"

export interface PlacedBank {
  request: SimpleRouteJson
  plan: RepairedBusDogbones
}

// An approach close to several terminals is more likely to cut off the
// whole row than one that passes close to a single pad.
export function* nearbyBanks({
  request,
  placed,
}: {
  request: SimpleRouteJson
  placed: PlacedBank[]
}): Generator<PlacedBank[]> {
  const pads = terminals(request)
  const pitch =
    (request.minViaPadDiameter ?? 0.6) + (request.defaultObstacleMargin ?? 0)
  const ranked = placed.map((bank) => {
    const sites = bank.plan.escapes.flatMap((t) => t.route)
    let score = 0
    for (const pad of pads) {
      let nearest = Infinity
      for (const site of sites) nearest = Math.min(nearest, distance(site, pad))
      score += 1 / (pitch / 2 + nearest) ** 1.5
    }
    return { bank, score }
  })
  const local = ranked
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.bank)
  if (!local.length) return
  yield local.slice(0, 1)
  if (local.length < 2) return
  const nearest = local.slice(0, 2)
  yield nearest

  // A branch left on a shared port can pin a whole row in place.
  const ports = placedPorts(nearest)
  const group = local.filter(
    (bank) =>
      nearest.includes(bank) ||
      terminals(bank.request).some(
        (p) => p.pcb_port_id && ports.has(p.pcb_port_id),
      ),
  )
  if (group.length > nearest.length) yield group
}

function terminals(request: SimpleRouteJson): Terminal[] {
  return request.connections.flatMap((c) => c.pointsToConnect)
}

export function placedPorts(
  banks: Pick<PlacedBank, "request">[],
): Set<PcbPortId> {
  const ports = new Set<PcbPortId>()
  for (const bank of banks) {
    for (const { pcb_port_id } of terminals(bank.request)) {
      if (pcb_port_id) ports.add(pcb_port_id)
    }
  }
  return ports
}

// Finish other branches on the ports that just moved before an unrelated
// bank can close their approaches. Preserve width order for independent rows.
export function prioritizeSharedPorts({
  pending,
  moved,
}: {
  pending: SimpleRouteJson[]
  moved: PlacedBank[]
}): void {
  const ports = placedPorts(moved)
  pending.sort((a, b) => sharedPortCount(b, ports) - sharedPortCount(a, ports))
}

export function sharedPortCount(
  request: SimpleRouteJson,
  ports: Set<PcbPortId>,
): number {
  return terminals(request).filter(
    (pad) => pad.pcb_port_id && ports.has(pad.pcb_port_id),
  ).length
}

// A long surface detour can seal a row of pads even when none of its
// bends is close to them. Measure the segments before moving a via row.
export function blockingDetour({
  placed,
  request,
}: {
  placed: PlacedBank[]
  request: SimpleRouteJson
}): PlacedBank | undefined {
  const pads = terminals(request)
  const pitch =
    (request.minViaPadDiameter ?? 0.6) + (request.defaultObstacleMargin ?? 0)
  let longest = 0
  let blocker: PlacedBank | undefined
  for (const bank of placed) {
    for (const { route } of bank.plan.escapes) {
      const direct = distance(route[0], route.at(-1)!)
      const extra = length(route) - direct
      if (extra <= direct || extra <= longest) continue
      const crosses = route.some(
        (p, i) =>
          i > 0 &&
          pads.some(
            (pad) =>
              pointSegmentDistanceToPoints(pad, route[i - 1], p) < 2 * pitch,
          ),
      )
      if (!crosses) continue
      longest = extra
      blocker = bank
    }
  }
  return blocker
}

// A pad over a carrier cannot drill straight through it. Once an aligned
// landing fails, give banks with fewer open pad exits the first free span.
export function prioritizeCoveredPads({
  pending,
  placed,
}: {
  pending: SimpleRouteJson[]
  placed: PlacedBank[]
}): void {
  const traces = placed.flatMap((b) => b.plan.traces)
  const scores = new Map<SimpleRouteJson, number>()
  for (const request of pending) {
    const clearance =
      request.defaultObstacleMargin! +
      (request.minViaPadDiameter! + request.minTraceWidth) / 2
    let covered = 0
    for (const pad of terminals(request)) {
      const blocked = traces.some(({ route }) =>
        route.some(
          (p, i) =>
            i > 0 &&
            pointSegmentDistanceToPoints(pad, route[i - 1], p) < clearance,
        ),
      )
      if (blocked) covered++
    }
    scores.set(request, covered / request.connections.length)
  }
  pending.sort((a, b) => scores.get(b)! - scores.get(a)!)
}
