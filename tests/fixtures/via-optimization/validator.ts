import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import type { RouteViaOptimizationOptions, SimpleRouteJson } from "../../../lib"
import { nativeValidationSrj } from "../expect-completed-routing"

export function validator(
  input: SimpleRouteJson,
): RouteViaOptimizationOptions["validate"] {
  const inputSrj = nativeValidationSrj(input)
  return (traces) => {
    const routedSrj = nativeValidationSrj({ ...input, traces: [...traces] })
    return (
      validateOriginalEndpointConnectivity({ inputSrj, routedSrj }).valid &&
      validateRoutedCopperDrc({ inputSrj, routedSrj, clearance: 0.1 }).valid
    )
  }
}
