import { routeAlternateSignalDogbones } from "./alternate-signal-dogbones"
import { getExtendedPadEscapes } from "./extended-pad-escapes"
import { initialSignalDogbones } from "./initial-signal-dogbones"
import { isNoLocalDogboneAssignment } from "./is-no-local-dogbone-assignment"
import { requestDrillsItsPads } from "./request-drills-its-pads"
import type { SimpleRouteJson } from "./types"

type Options = Parameters<typeof routeAlternateSignalDogbones>[1]
type Dogbones = ReturnType<typeof routeAlternateSignalDogbones>

/** Signals with no legal local via site run between the pads on their own
 * layer to a farther site instead of staying on their native surface, so they
 * still reach their bus's layer. `null` when every signal has a local site,
 * when no farther site exists, or when the request drills its pads. */
export function farEscapeSignalDogbones(
  input: SimpleRouteJson,
  options: Options,
  attempt: number,
): Dogbones | null {
  if (requestDrillsItsPads(input)) return null
  try {
    routeAlternateSignalDogbones(input, options, attempt)
    return null
  } catch (error) {
    if (!isNoLocalDogboneAssignment(error)) throw error
  }
  const extended = getExtendedPadEscapes(input, options)
  if (!extended) return null
  try {
    const rest = initialSignalDogbones(extended.input, options, attempt)
    return {
      connections: rest.connections,
      traces: [...rest.traces, ...(extended.traces as Dogbones["traces"])],
    }
  } catch (error) {
    if (!isNoLocalDogboneAssignment(error)) throw error
    return null
  }
}
