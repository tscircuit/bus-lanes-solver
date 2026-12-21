import { assembleBank } from "./assemble-bank"
import { distance } from "./geometry"
import { clearLandings, gridBanks } from "./multi-row-bank"
import type { PlacedBank } from "./nearby-banks"
import { nudgeViaRow } from "./nudge-via-row"
import type { BankLane } from "./project-bus-bank"
import { bankViaClearance } from "./project-bus-bank"
import type { ViaRow } from "./project-via-rows"
import {
  directPaths,
  getBankContext,
  rankCorridors,
  routeMultiRowBank,
} from "./route-bus-bank"
import type { Point, SimpleRouteJson, Terminal } from "./types"
import { type Copper, fixedCopper, VectorScene } from "./vector-scene"

export interface LandingChoice extends PlacedBank {
  copper: Copper[]
  links: { pad: Terminal; site: Point }[]
}

export interface Lattice extends Point {
  pitch: number
}

export function ballLattice(pads: Point[]): Lattice | undefined {
  const xs = Array.from(new Set(pads.map((p) => +p.x.toFixed(6)))).sort(
    (a, b) => a - b,
  )
  const ys = Array.from(new Set(pads.map((p) => +p.y.toFixed(6)))).sort(
    (a, b) => a - b,
  )
  if (xs.length < 2 || ys.length < 2) return
  const pitch = +Math.min(
    ...xs.slice(1).map((x, i) => x - xs[i]),
    ...ys.slice(1).map((y, i) => y - ys[i]),
  ).toFixed(6)
  if (!pitch) return
  for (const axis of [xs, ys]) {
    if (
      axis.some(
        (x) =>
          Math.abs((x - axis[0]) / pitch - Math.round((x - axis[0]) / pitch)) >
          1e-5,
      )
    )
      return
  }
  return {
    x: +(xs[0] + pitch * (Math.round((xs.length - 1) / 2) - 0.5)).toFixed(6),
    y: +(ys[0] + pitch * (Math.round((ys.length - 1) / 2) - 0.5)).toFixed(6),
    pitch,
  }
}

function* parallelRows({
  pads,
  lattice,
  direction,
}: {
  direction?: Point
  pads: Point[]
  lattice: Lattice
}): Generator<ViaRow> {
  const first = pads[0]
  const last = pads.at(-1)!
  const horizontal = Math.abs(last.x - first.x) > Math.abs(last.y - first.y)
  const { x: dx, y: dy } = direction ?? {
    x: horizontal ? Math.sign(last.x - first.x) : 0,
    y: horizontal ? 0 : Math.sign(last.y - first.y),
  }
  const heading = ((Math.atan2(dy, dx) * 4) / Math.PI + 6) % 8
  const { pitch } = lattice
  // Allow a full row of lateral movement and two spare pitches for a turn.
  const reach = pads.length + 2
  for (let a = -reach; a <= reach; a++) {
    for (let b = -reach; b <= reach; b++) {
      const fraction = (pads.length - 1) / 2 - Math.floor((pads.length - 1) / 2)
      const center = {
        x: lattice.x + (a + fraction * dx) * pitch,
        y: lattice.y + (b + fraction * dy) * pitch,
      }
      const paths = pads.map((_, i) => {
        const offset = (i - (pads.length - 1) / 2) * pitch
        return [{ x: center.x + dx * offset, y: center.y + dy * offset }]
      })
      yield { center, heading, paths, length: 0, straight: false }
    }
  }
}

interface LandingSearch {
  input: SimpleRouteJson
  lattice: Lattice
  aligned: boolean
  direction?: Point
  staggeredLanding?: boolean
  refine?: LandingChoice
}

function* projectRows({
  input,
  lattice,
  aligned,
  staggeredLanding = false,
  refine,
  direction,
}: LandingSearch): Generator<void | BankLane[]> {
  const bank = getBankContext(input)
  if (!bank) return
  const outside = aligned
  const extent = Math.max(
    ...bank.pins.map((p) => distance(bank.pins[0].to, p.to)),
  )
  const wide = (bank.pins.length - 1) * bank.pitch > extent + 1e-6
  const slideLaunch = aligned || !wide
  for (const grid of gridBanks({
    ...bank,
    sharedLanding: true,
    staggeredLanding,
    outside,
    slideLaunch,
  })) {
    if (!grid) {
      yield
      continue
    }
    const { ctx, launches } = grid
    const wireGap = input.defaultObstacleMargin! + input.minTraceWidth
    const trackSpace =
      input.minViaPadDiameter! + input.defaultObstacleMargin! + wireGap
    // Leave a wire channel between drills on a row wider than the ball field.
    const spacing = wide && !aligned ? trackSpace : lattice.pitch
    if (Math.abs(ctx.pitch - spacing) > 1e-6) continue
    if (!aligned) {
      if (refine) {
        const proposals = nudgeViaRow({
          choice: refine,
          step: ctx.width,
          reach: 2 * ctx.pitch,
        })
        grid.landings = clearLandings({
          grid: grid.grid,
          fixed: grid.fixed,
          landings: proposals,
        })
      }
      yield* routeMultiRowBank(grid)
      continue
    }
    if (
      ctx.pins.some(
        ({ from, connection }) => from !== connection.pointsToConnect[0],
      )
    )
      continue
    const { width, pitch, pins, copper } = ctx
    const scene = new VectorScene(
      input,
      { name: "", pointsToConnect: [{ ...pins[0].from, layer: "bottom" }] },
      width,
      copper,
    )
    const radius = ((pins.length - 1) * pitch) / 2
    for (const landing of parallelRows({
      pads: pins.map((p) => p.to),
      lattice,
      direction,
    })) {
      const ordered = launches
        .slice()
        .sort(
          (a, b) =>
            distance(a.center, landing.center) -
            distance(b.center, landing.center),
        )
      const paths = directPaths(
        { launches: ordered, landings: [landing], radius, allowReturn: true },
        width + bankViaClearance(input),
      )
      const options = yield* rankCorridors(
        { paths, scene, sites: [], preferFacing: false },
        ctx,
      )
      for (const { lanes } of options) yield lanes
    }
  }
}

export function* landingChoices({
  request,
  ...search
}: LandingSearch & { request: SimpleRouteJson }): Generator<
  void,
  LandingChoice[]
> {
  const { input } = search
  const choices: LandingChoice[] = []
  const seen = new Set<string>()
  for (const lanes of projectRows(search)) {
    if (!lanes) {
      yield
      continue
    }
    if (lanes.some((lane) => lane.connection.pointsToConnect[0] !== lane.from))
      continue
    const ends = lanes.map((l) => l.carrier.at(-1)!)
    const key = [ends[0], ends.at(-1)!]
      .map((p) => p.x.toFixed(6) + "," + p.y.toFixed(6))
      .join("/")
    if (seen.has(key)) continue
    // The near approach is still open. Only the opposite end, carrier and
    // drills are reserved until the banks negotiate the shared surface.
    const plan = assembleBank({ input, bank: lanes, surface: "top" })
    if (!plan) continue
    seen.add(key)
    const links = lanes.map(({ connection }, i) => ({
      pad: connection.pointsToConnect[1],
      site: ends[i],
    }))
    const copper = fixedCopper({
      ...input,
      obstacles: [],
      traces: [...plan.traces, ...plan.escapes],
    }).filter((c) => c.layer === "bottom")
    choices.push({ request, plan, links, copper })
    if (choices.length >= 180) break
  }
  return choices
}
