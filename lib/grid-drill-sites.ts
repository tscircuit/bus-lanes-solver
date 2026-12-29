import type { BankContext } from "./find-via-rows"
import { pointSegmentDistanceToPoints } from "./geometry"
import { bankViaClearance, type BankLane } from "./project-bus-bank"
import type { Point } from "./types"

type PadCenterKey = string

function padKey(x: number, y: number): PadCenterKey {
  return `${x.toFixed(5)},${y.toFixed(5)}`
}

// Four adjacent square lands bound a possible escape via. Count each gap
// once, even when several lanes pass over it on the back of the package.
export function getGridDrillSites({ input, pitch }: BankContext): Point[] {
  const pads = input.obstacles.filter(
    (pad) => pad.width === pad.height && pad.width < pitch,
  )
  const centers = new Set(pads.map(({ center }) => padKey(center.x, center.y)))
  const sites: Point[] = []
  for (const {
    center: { x, y },
  } of pads) {
    if (!centers.has(padKey(x + pitch, y))) continue
    if (!centers.has(padKey(x, y + pitch))) continue
    if (!centers.has(padKey(x + pitch, y + pitch))) continue
    sites.push({ x: x + pitch / 2, y: y + pitch / 2 })
  }
  return sites
}

function crossesSite(
  site: Point,
  { lanes, clearance }: { lanes: BankLane[]; clearance: number },
): boolean {
  for (const { carrier } of lanes) {
    for (let i = 1; i < carrier.length; i++) {
      if (
        pointSegmentDistanceToPoints(site, carrier[i - 1], carrier[i]) <
        clearance - 1e-7
      )
        return true
    }
  }
  return false
}

export function blockedSiteCost(
  { sites, lanes }: { sites: Point[]; lanes: BankLane[] },
  { input, pitch, width }: BankContext,
): number {
  const clearance =
    ((input.minViaPadDiameter ?? 0.6) + width) / 2 + bankViaClearance(input)
  let blocked = 0
  for (const site of sites) {
    if (crossesSite(site, { lanes, clearance })) blocked++
  }
  // Moving a dogbone out of its cell and back costs two pitches.
  return blocked * 2 * pitch
}
