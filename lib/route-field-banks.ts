import { validateBoardBranches } from "./board-branches/route-board-branches"
import { busLaneViolation } from "./bus-lane-violation"
import { extendFieldRow } from "./extend-field-row"
import type { BankContext } from "./find-via-rows"
import { distance } from "./geometry"
import { joinSignalEscapes } from "./join-signal-escapes"
import { fieldRows } from "./project-field-rows"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import { packageBank } from "./route-bus-bank"
import { siteSearch } from "./route-site-row"
import { ballLattice } from "./shared-landing-candidates"
import type { SimpleRouteJson } from "./types"

export function landsOnBalls(request: SimpleRouteJson): boolean {
  return request.connections.every(({ pointsToConnect: [, pad] }) =>
    request.obstacles.some(
      (o) =>
        o.width === o.height &&
        o.layers.length === 1 &&
        distance(o.center, pad) < 1e-6 &&
        o.width < 2 * request.minViaPadDiameter!,
    ),
  )
}

// Separate pad rows can escape independently. Reserve space together
// only when the other banks compete for both rows and columns of the
// widest bank. Adjacent rows use the same half-pitch drill channel.
export function interleavedBanks(
  requests: SimpleRouteJson[],
): SimpleRouteJson[] | undefined {
  const group = requests.filter(landsOnBalls)
  if (group.length < 2 || group.length > 4) return
  const pins = group.flatMap((r) =>
    r.connections.map((c) => c.pointsToConnect[1]),
  )
  if (
    pins.length > 36 ||
    new Set(pins.map((p) => p.pcb_port_id)).size !== pins.length
  )
    return
  const grid = ballLattice(pins)
  if (!grid) return
  // Staggering adjacent rows requires branches on both sides of the wide
  // bank. A lone neighbor must overlap it on both axes to compete.
  const offsets = group.length > 2 ? [-grid.pitch, 0, grid.pitch] : [0]
  for (const axis of ["x", "y"] as const) {
    const lanes = new Set<string>()
    for (const {
      pointsToConnect: [, pad],
    } of group[0].connections) {
      for (const offset of offsets) {
        lanes.add((pad[axis] + offset).toFixed(6))
      }
    }
    for (const bank of group.slice(1)) {
      if (
        !bank.connections.some(({ pointsToConnect: [, pad] }) =>
          lanes.has(pad[axis].toFixed(6)),
        )
      )
        return
    }
  }
  return group
}

function planForField(
  request: SimpleRouteJson,
  pitch: number,
): BankContext | undefined {
  const ctx = packageBank(request)
  if (!ctx || ctx.pitch > pitch) return
  return { ...ctx, pitch }
}

export function* routeFieldBanks({
  input,
  requests,
}: {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
}): Generator<void, RepairedBusDogbones | undefined> {
  const lattice = ballLattice(
    requests.flatMap((r) => r.connections.map((c) => c.pointsToConnect[1])),
  )
  if (!lattice) return
  const { pitch } = lattice
  const banks: BankContext[] = []
  for (const request of requests) {
    const ctx = planForField(request, pitch)
    if (!ctx) return
    banks.push(ctx)
  }
  const pads = banks.flatMap((b) => b.pins.map((p) => p.to))
  const state = siteSearch({
    input,
    pads,
    margin: 15 * pitch,
  })
  if (!state) return
  for (const field of fieldRows({ banks, state })) {
    if (!field) {
      yield
      continue
    }
    const plans: RepairedBusDogbones[] = []
    let at = 0
    for (const [i, request] of requests.entries()) {
      const traces = plans.flatMap((p) => [...p.traces, ...p.escapes])
      const bank = planForField({ ...request, traces }, pitch)!
      const plan = yield* extendFieldRow({
        bank,
        track: field.staggered ? plans[0]?.traces[0] : undefined,
        bend: field.staggered && i > 0,
        sites: field.sites[i],
        approaches: field.paths.slice(at, at + bank.pins.length),
        reserved: field.sites.slice(i + 1).flat(),
      })
      if (!plan) break
      plans.push(plan)
      at += bank.pins.length
    }
    if (plans.length !== requests.length) continue
    const complete = finishBanks(input, plans)
    if (complete) return complete
  }
}

export function finishBanks(
  input: SimpleRouteJson,
  plans: RepairedBusDogbones[],
): RepairedBusDogbones | undefined {
  const traces = plans.flatMap((b) => b.traces)
  const escapes = plans.flatMap((b) => b.escapes)
  const connections = plans.flatMap((b) => b.input.connections)
  const joined = traces.map((t) =>
    joinSignalEscapes(
      t,
      escapes.filter((e) => e.connection_name === t.connection_name),
    ),
  )
  if (busLaneViolation(input, joined) || !validateBoardBranches(input, joined))
    return
  return {
    input: { ...input, connections, traces: escapes },
    traces,
    escapes,
  }
}
