import type { Trace } from "../types"
import type { RouteViaOptimizationOptions } from "./types"

export function getSearchLimits<T extends Trace>(
  options: RouteViaOptimizationOptions<T>,
) {
  const {
    maxViasPerSpan = 6,
    maxCandidates = 512,
    maxIterations = 512,
    searchPadding,
    gridStep,
  } = options
  if (!Number.isInteger(maxViasPerSpan) || maxViasPerSpan < 2)
    throw Error("maxViasPerSpan must be an integer of at least two")
  if (!Number.isSafeInteger(maxIterations) || maxIterations < 0)
    throw Error("maxIterations must be a nonnegative integer")
  if (!Number.isInteger(maxCandidates) || maxCandidates < 0)
    throw Error("maxCandidates must be a nonnegative integer")
  if (
    searchPadding !== undefined &&
    (!Number.isFinite(searchPadding) || searchPadding < 0)
  )
    throw Error("searchPadding must be finite and nonnegative")
  if (gridStep !== undefined && (!Number.isFinite(gridStep) || gridStep <= 0))
    throw Error("gridStep must be finite and positive")
  return {
    maxViasPerSpan,
    maxCandidates,
    maxIterations,
    searchPadding,
    gridStep,
  }
}
