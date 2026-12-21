import type { FailedSurfaceRows } from "./failed-surface-rows"
import { assembleBank } from "./assemble-bank"
import type { RepairedBusDogbones } from "./repair-bus-dogbones"
import type { SimpleRouteJson } from "./types"
import { routeParallelSpan, type SpanSearch } from "./route-parallel-span"
import { joinSignalEscapes } from "./join-signal-escapes"
import { joinedSignalGeometryIsValid } from "./joined-signal-geometry"
import { routeBusBank } from "./route-bus-bank"
export function* planBank({
  input,
  reserveBanks = false,
  retry,
  failedRows,
  bounded = Boolean(retry),
}: {
  bounded?: boolean
  input: SimpleRouteJson
  reserveBanks?: boolean
  failedRows?: FailedSurfaceRows
  retry?: "shared" | "wider" | "outside" | "turn"
}): Generator<void, RepairedBusDogbones | undefined> {
  const surface = input.connections[0].pointsToConnect[0].layer
  // Cap the work per alternative so a single projected bank cannot
  // exhaust the search before trying a straight span.
  let remaining = 1_600
  for (const bank of routeBusBank({ input, reserveBanks, retry, failedRows })) {
    if (bounded && remaining-- <= 0) return
    if (!bank) {
      yield
      continue
    }
    const plan = assembleBank({ input, bank, surface })
    if (plan) return plan
  }
}

export function* spanPlan(
  input: SimpleRouteJson,
  mode: SpanSearch = "initial",
): Generator<void, RepairedBusDogbones | undefined> {
  for (const plan of spanPlans(input, mode)) {
    if (plan) return plan
    yield
  }
}

export function* spanPlans(
  input: SimpleRouteJson,
  mode: SpanSearch,
): Generator<void | RepairedBusDogbones> {
  for (const bank of routeParallelSpan(input, mode)) {
    if (!bank) {
      yield
      continue
    }
    const plan = assembleBank({ input, bank, surface: "top" })
    if (!plan) continue
    const valid = plan.traces.every((t) =>
      joinedSignalGeometryIsValid({
        input,
        trace: joinSignalEscapes(
          t,
          plan.escapes.filter((e) => e.connection_name === t.connection_name),
        ),
      }),
    )
    if (valid) yield plan
  }
}
