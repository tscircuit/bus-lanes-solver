import { validateRoutedCopperDrc } from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "../types"

export function clear(input: SimpleRouteJson, traces: Trace[]): boolean {
  const clearance = input.defaultObstacleMargin
  if (!clearance) return false
  const inputSrj = {
    ...input,
    traces: [],
    obstacles: input.obstacles.map((pad) => ({
      ...pad,
      type: "rect" as const,
    })),
  }
  const copper = traces.map((t) => ({
    ...t,
    connection_name: t.connection_name ?? t.pcb_trace_id,
  }))
  return validateRoutedCopperDrc({
    inputSrj,
    routedSrj: { ...inputSrj, traces: copper },
    clearance,
  }).valid
}
