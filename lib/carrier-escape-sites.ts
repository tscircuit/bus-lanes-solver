import {
  expandedSignalSites,
  generatedEscapeHolesConflict,
  type ExpandedSignalSite,
} from "./expanded-signal-sites"
import { distance } from "./geometry"
import type { Connection, SimpleRouteJson } from "./types"
import { fixedCopper, copperTooClose, type Copper } from "./vector-scene"

export interface Site extends ExpandedSignalSite {
  pieces: Copper[]
}

export interface Launch {
  connection: Connection
  layer: string
  end: number
  site?: Site
  alternatives?: Site[]
}

export function siteWithCopper(
  input: SimpleRouteJson,
  site: ExpandedSignalSite,
): Site {
  const pieces = fixedCopper({ ...input, obstacles: [], traces: [site.escape] })
  return { ...site, pieces }
}

export function escapeSitesConflict(
  input: SimpleRouteJson,
  a: Site,
  b: Site,
): boolean {
  const gap =
    input.minTraceToPadEdgeClearance ?? input.defaultObstacleMargin ?? 0.075
  if (generatedEscapeHolesConflict(input, [a.escape], [b.escape])) return true
  for (const wire of a.pieces) {
    if (
      b.pieces.some(
        (other) =>
          other.layer === wire.layer &&
          copperTooClose(wire.a, wire.b, other, wire.radius + gap - 1e-8),
      )
    )
      return true
  }
  return false
}

export function* expandLaunchSites(
  input: SimpleRouteJson,
  launches: Launch[],
  launch: Launch,
): Generator<void, Site[]> {
  if (launch.alternatives) return launch.alternatives
  const { connection, layer } = launch
  const ends = yield* expandedSignalSites({
    input,
    connection,
    targetLayer: layer,
    keepAnnulusOffPad: true,
  })
  for (const item of launches) {
    if (item.connection !== connection) continue
    item.alternatives = ends[item.end]
      .map((site) => siteWithCopper(input, site))
      .sort((a, b) => a.length - b.length)
  }
  return launch.alternatives ?? []
}

export function getBlockingLaunches(
  input: SimpleRouteJson,
  launches: Launch[],
  site: Site,
): Launch[] {
  return launches.filter(
    (l) => l.site && escapeSitesConflict(input, l.site, site),
  )
}

// Prefer free sites. Only move a neighbor when a single exchange frees a
// viable escape, without disturbing any other assigned via.
export function* placeLaunch(
  input: SimpleRouteJson,
  launches: Launch[],
  launch: Launch,
): Generator<void, boolean> {
  const swaps: { site: Site; neighbor: Launch }[] = []
  for (const site of launch.alternatives!) {
    const blocked = getBlockingLaunches(input, launches, site)
    if (!blocked.length) {
      launch.site = site
      return true
    }
    if (blocked.length === 1) swaps.push({ site, neighbor: blocked[0] })
  }
  for (const { site, neighbor } of swaps) {
    for (const alt of yield* expandLaunchSites(input, launches, neighbor)) {
      if (escapeSitesConflict(input, site, alt)) continue
      if (getBlockingLaunches(input, launches, alt).some((l) => l !== neighbor))
        continue
      launch.site = site
      neighbor.site = alt
      return true
    }
  }
  return false
}
