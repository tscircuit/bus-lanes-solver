import { assembleBank } from "./assemble-bank"
import { headingOf } from "./extend-field-row"
import { distance } from "./geometry"
import { getBusBank, type BusBank } from "./get-bus-bank"
import type { PlacedBank } from "./nearby-banks"
import { padExit } from "./project-bus-bank"
import type { ViaRow } from "./project-via-rows"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { directPaths, getBankContext, rankCorridors } from "./route-bus-bank"
import { meanPoint, routeSites, siteSearch } from "./route-site-row"
import type { Point, SimpleRouteJson } from "./types"
import {
  copperTooClose,
  fixedCopper,
  VectorScene,
  type Copper,
} from "./vector-scene"

export function bankCopper({ request, plan }: PlacedBank): Copper[] {
  return fixedCopper({
    ...request,
    obstacles: [],
    traces: [...plan.traces, ...plan.escapes],
  })
}

export function crossingCount(bank: PlacedBank, other: Copper[]): number {
  const clearance = bank.request.defaultObstacleMargin!
  let count = 0
  for (const a of bankCopper(bank)) {
    for (const b of other) {
      if (a.layer !== b.layer) continue
      if (copperTooClose(a.a, a.b, b, a.radius + clearance - 1e-7)) count++
    }
  }
  return count
}

export function viaRow(paths: Point[][]): ViaRow {
  const sites = paths.map((path) => path.at(-1)!)
  return {
    paths,
    center: meanPoint(sites),
    heading: headingOf(sites),
    length: 0,
    straight: false,
  }
}

interface Crossing {
  input: SimpleRouteJson
  previous: RepairedBusDogbones
  acrossBank: RepairedBusDogbones
}

// Extend straight escapes together past the crossing. Each via must stay
// on the first segment of its own carrier, before the first turn.
function* slideRow(
  { input, previous }: Crossing,
  row: BusBank,
  pitch: number,
): Generator<void, RepairedBusDogbones | undefined> {
  const lanes = row.pins.map(({ connection, from }, i) => {
    const trace = previous.traces[i]
    const launch = previous.escapes[2 * i].route.slice(0, -2)
    const landing = previous.escapes[2 * i + 1].route.slice(0, -2)
    let carrier = trace.route
    if (distance(launch.at(-1)!, carrier[0]) > 1e-6)
      carrier = carrier.toReversed()
    return { connection, from, launch, landing, carrier }
  })
  const { along, across } = row
  const sign = Math.sign(lanes[0].carrier[0][along] - lanes[0].from[along])
  let reach = Infinity
  for (const {
    launch,
    carrier: [a, b],
    from,
  } of lanes) {
    if (
      launch.length !== 2 ||
      Math.abs(a[across] - b[across]) > 1e-6 ||
      Math.abs(from[across] - a[across]) > 1e-6
    )
      return
    reach = Math.min(reach, (b[along] - a[along]) * sign)
  }
  for (let shift = pitch; shift < reach; shift += pitch) {
    yield
    const bank = lanes.map((lane) => {
      const a = lane.carrier[0]
      const site = { x: a.x, y: a.y, [along]: a[along] + shift * sign }
      return {
        ...lane,
        launch: [lane.from, site],
        carrier: [site, ...lane.carrier.slice(1)],
      }
    })
    const plan = assembleBank({ input, bank, surface: "top" })
    if (plan) return plan
  }
}

// The existing far escape can stay in place when a whole row turns
// out of the package and crosses above a perpendicular carrier.
export function* relocateBusRow(
  crossing: Crossing,
): Generator<void, RepairedBusDogbones | undefined> {
  const { input, previous, acrossBank } = crossing
  const row = getBusBank(input.connections)
  const ctx = getBankContext(input)
  if (!row || !ctx || previous.escapes.length !== 2 * row.pins.length) return
  const { along, across, pins } = row
  if (
    pins.some(
      ({ connection, from }, i) =>
        connection.name !== previous.traces[i].connection_name ||
        from.layer !== "top",
    )
  )
    return
  const { pitch, width } = ctx
  const straight = yield* slideRow(crossing, row, pitch)
  if (straight) return straight
  const pads = pins.map((p) => p.from)
  const first = pins[0]
  const exit = padExit(input, {
    connection: first.connection,
    terminal: first.from,
  })
  if (exit?.axis !== along) return
  const outward = Math.sign(
    previous.escapes[0].route.at(-1)![along] - first.from[along],
  )
  const turn = Math.sign(
    meanPoint(pins.map((p) => p.to))[across] - meanPoint(pads)[across],
  )
  if (!outward || !turn) return
  const edge = Math.max(
    ...acrossBank.traces.flatMap((t) => t.route.map((p) => turn * p[across])),
  )
  const grid = siteSearch({
    input,
    pads,
    margin: Math.max(12, pitch * pins.length * 2),
  })
  if (!grid) return
  const {
    search: { grid: board },
    fixed,
  } = grid
  // Don't wrap an escape behind its own pad bank and wall off adjacent pins.
  for (let i = 0; i < board.area; i++) {
    if (outward * (board.point(i)[along] - first.from[along]) < -1e-6)
      fixed[i] = -1
  }
  const step = board.step
  const start =
    Math.ceil((outward * first.from[along] + exit.reach - 1e-7) / step) * step
  const landing = viaRow(
    previous.escapes
      .filter((_, i) => i % 2 === 1)
      .map((e) => e.route.slice(0, -2)),
  )
  const scene = new VectorScene(
    input,
    { name: "", pointsToConnect: [{ ...first.from, layer: "bottom" }] },
    width,
    ctx.copper,
  )
  for (let offset = 0; offset < 4; offset++) {
    const sites = pins.map((_, i) => ({
      x: 0,
      y: 0,
      [along]: outward * (start + i * pitch),
      [across]:
        turn * (Math.ceil((edge - 1e-7) / step) * step + (offset + 1) * pitch),
    }))
    const paths = yield* routeSites({
      state: grid,
      sites,
      trial: { passes: 55, conflicts: Infinity },
      expansions: 600000,
    })
    if (!paths) continue
    const corridors = directPaths(
      {
        launches: [viaRow(paths)],
        landings: [landing],
        radius: ((pins.length - 1) * pitch) / 2,
        allowReturn: true,
      },
      pitch / 2,
    )
    const ranked = yield* rankCorridors(
      { paths: corridors, scene, preferFacing: false, sites: [] },
      ctx,
    )
    for (const { lanes } of ranked) {
      const plan = assembleBank({ input, bank: lanes, surface: "top" })
      if (plan) return plan
    }
  }
}
