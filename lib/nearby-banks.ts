import { distance } from "./geometry"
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

function placedPorts(banks: PlacedBank[]): Set<PcbPortId> {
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

function sharedPortCount(
  request: SimpleRouteJson,
  ports: Set<PcbPortId>,
): number {
  return terminals(request).filter(
    (pad) => pad.pcb_port_id && ports.has(pad.pcb_port_id),
  ).length
}
