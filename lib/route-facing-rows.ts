import { snapToPitch } from "./corner-rows"
import { assembleBank } from "./assemble-bank"
import { findViaRows, rowPads, type BankContext } from "./find-via-rows"
import { getBusBank } from "./get-bus-bank"
import { bankViaClearance } from "./project-bus-bank"
import type { ViaRow } from "./project-via-rows"
import { viaRow } from "./relocate-bus-row"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { directPaths, packageBank, rankCorridors } from "./route-bus-bank"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import { searchBusCorridor } from "./search-bus-corridor"
import type { SimpleRouteJson } from "./types"
import { VectorScene } from "./vector-scene"

export function* joinRows({
  bank,
  launch,
  landing,
}: {
  bank: BankContext
  launch: ViaRow
  landing: ViaRow
}): Generator<void, RepairedBusDogbones | undefined> {
  const { input, width, pitch, pins, copper } = bank
  const radius = (pitch * (pins.length - 1)) / 2
  const connection = {
    name: "",
    pointsToConnect: [{ ...pins[0].from, layer: "bottom" as const }],
  }
  const detours = searchBusCorridor({
    launches: [launch],
    landings: [landing],
    radius,
    scene: new VectorScene(input, connection, width + 2 * radius, copper),
    pitch: width + bankViaClearance(input),
    limit: 16000,
  })
  const scene = new VectorScene(input, connection, width, copper)
  const direct = directPaths(
    { launches: [launch], landings: [landing], radius, allowReturn: true },
    width + bankViaClearance(input),
  )
  for (const paths of [direct, detours]) {
    const candidates = yield* rankCorridors(
      { paths, scene, preferFacing: false, sites: [] },
      bank,
    )
    for (const { lanes } of candidates) {
      const plan = assembleBank({ input, bank: lanes, surface: "top" })
      if (plan) return plan
    }
  }
}

// When the far pins wrap around a package, project them onto a row
// parallel to the straight bank. Putting that row on the outer edge
// leaves the space between packages available for neighboring buses.
export function* routeFacingRows(
  input: SimpleRouteJson,
): Generator<void, RepairedBusDogbones | undefined> {
  const straight = getBusBank(input.connections)
  if (
    !straight ||
    straight.pins.some((p) => p.from !== p.connection.pointsToConnect[1])
  )
    return
  const bank = packageBank(input)
  if (!bank) return
  const { along, across } = straight
  const { width, pitch, pins } = bank
  const pads = rowPads("from", bank)
  if (
    !pads.some((p) => p.axis === along) ||
    !pads.some((p) => p.axis === across)
  )
    return
  const center = meanPoint(pads)
  const direction = Math.sign(center[along] - pins[0].to[along])
  const order = Math.sign(pins[1].to[across] - pins[0].to[across])
  const radius = ((pins.length - 1) * pitch) / 2
  const reach = Math.max(...pads.map((p) => p.reach))
  const level =
    direction *
    width *
    Math.ceil((direction * center[along] + radius + reach) / width)
  const start = snapToPitch(center[across] - order * radius, width)
  const sites = pins.map((_, i) => ({
    ...center,
    [along]: level,
    [across]: start + i * order * pitch,
  }))
  const state = siteSearch({
    input,
    pads: pins.map((p) => p.from),
    margin: 32 * pitch,
  })
  if (!state) return
  const paths = yield* routeSites({
    state,
    sites,
    trial: { passes: 60, conflicts: Infinity, dense: true },
    expansions: 6000000,
  })
  if (!paths) return
  const launch = viaRow(paths)
  const landings = yield* findViaRows(
    { side: "to", extensions: [0], shifts: [0] },
    bank,
  )
  for (const landing of landings) {
    if ((landing.center[along] - pins[0].to[along]) * direction <= 0) continue
    const plan = yield* joinRows({ bank, launch, landing })
    if (plan) return plan
  }
}
