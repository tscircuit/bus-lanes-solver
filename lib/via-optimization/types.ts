import type { SimpleRouteJson, Trace } from "../types"

export interface RouteViaOptimizationOptions<T extends Trace = Trace> {
  /** Audit the input and final proposal. A failed final audit discards all edits. */
  validate: (traces: readonly T[]) => boolean
  protectedConnectionNames?: readonly string[]
  /** Limit extra copper per replacement, or share savings across the board (default). */
  lengthBudget?: "span" | "board"
  maxViasPerSpan?: number
  maxCandidates?: number
  /** Padding and grid pitch are in mm. The default pitch is half a trace width for small areas and one width otherwise. */
  searchPadding?: number
  gridStep?: number
  /** Board-wide span attempts plus grid steps of up to 500 entries each. Defaults to 512. Zero disables search. */
  maxIterations?: number
}

export type RoutePoint = Trace["route"][number]
export type Replacement = { start: number; end: number; retain?: number }
export type Board = Omit<SimpleRouteJson, "traces">
export type SearchBudget = { remaining: number }
