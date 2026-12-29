import type { RoutingDrcTolerances, SimpleRouteJson } from "./types"

/** `input` under the DRC tolerances of a later request. A tolerance that
 * request leaves unset keeps the value of `input`. */
export function applyDrcTolerances(
  input: SimpleRouteJson,
  drcTolerances: RoutingDrcTolerances | undefined,
): SimpleRouteJson {
  const laterInput = { ...input }
  for (const [name, tolerance] of Object.entries(drcTolerances ?? {}))
    if (tolerance !== undefined)
      Object.assign(laterInput, { [name]: tolerance })
  return laterInput
}
