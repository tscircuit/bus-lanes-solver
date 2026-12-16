import { getFanoutValidationSrj } from "../lib/get-fanout-validation-srj"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { NativeCarrierRouter } from "../lib/native-carrier-router"
import { nativeGroupCenterlines } from "../lib/native-group-centerlines"
import {
  routeMatchedNativeSingleCarrier,
  type NativeSingleCarrierOptions,
} from "../lib/route-matched-native-single-carrier"
import { busLengthReports, pairLengthReports } from "../lib/route-lengths"
import { pairCouplingReports } from "../lib/pair-coupling"
import { exteriorPairSpacingReports } from "../lib/exterior-pair-spacing"
import type { SimpleRouteJson, Trace } from "../lib/types"

test("a translated native grid balances a laterally offset strobe without changing fixed fanouts", () => {
  const { input, options } = JSON.parse(
    gunzipSync(
      readFileSync(
        new URL(
          "./fixtures/h616-native-handoff/input.json.gz",
          import.meta.url,
        ),
      ),
    ).toString(),
  ) as { input: SimpleRouteJson; options: NativeSingleCarrierOptions }
  const before = structuredClone(input)
  let traces: Trace[] | null = null
  let selected = -1
  let forcedViaCount = 0
  let offGridViaCount = 0
  const nativeRoute = NativeCarrierRouter.prototype.route
  NativeCarrierRouter.prototype.route = function* (
    connection,
    searchOptions = {},
  ) {
    const via = searchOptions.forcedVia
    if (via) {
      forcedViaCount++
      const x = (via.x - this.routingBounds.minX) / this.step
      const y = (via.y - this.routingBounds.minY) / this.step
      if (
        Math.abs(x - Math.round(x)) > 1e-7 ||
        Math.abs(y - Math.round(y)) > 1e-7
      )
        offGridViaCount++
    }
    return yield* nativeRoute.call(this, connection, searchOptions)
  }
  try {
    for (const [index, centerlines] of nativeGroupCenterlines(input, {
      packageRegions: options.packageRegions,
    }).entries()) {
      const search = routeMatchedNativeSingleCarrier(input, {
        ...options,
        centerlines,
      })
      let result = search.next()
      let steps = 0
      try {
        while (!result.done && steps++ < 12_000) result = search.next()
        if (result.done && result.value) {
          traces = result.value
          selected = index
          break
        }
      } finally {
        if (!result.done) search.return(null)
      }
    }
  } finally {
    NativeCarrierRouter.prototype.route = nativeRoute
  }
  expect(forcedViaCount).toBeGreaterThan(0)
  expect(offGridViaCount).toBe(0)
  expect(traces).not.toBeNull()
  expect(selected).toBeGreaterThan(0)
  expect(traces).toHaveLength(11)
  const routed = { ...input, traces: [...input.traces!, ...traces!] }
  expect(
    validateOriginalEndpointConnectivity({
      inputSrj: getFanoutValidationSrj(input),
      routedSrj: getFanoutValidationSrj(routed),
    }).valid,
  ).toBe(true)
  const physical = { ...input, connections: options.fixedConnections! }
  expect(
    validateRoutedCopperDrc({
      inputSrj: getFanoutValidationSrj(physical),
      routedSrj: getFanoutValidationSrj({
        ...routed,
        connections: physical.connections,
      }),
      clearance: 0.1,
      allowBlindAndBuriedVias: false,
    }).valid,
  ).toBe(true)
  expect(
    busLengthReports(input, traces!).every(
      (r) => r.matched && r.aboveMinimumLength && r.withinLengthLimit,
    ),
  ).toBe(true)
  expect(pairLengthReports(input, traces!).every((r) => r.matched)).toBe(true)
  expect(pairCouplingReports(input, traces!).every((r) => r.matched)).toBe(true)
  expect(
    exteriorPairSpacingReports(input, traces!).every((r) => r.matched),
  ).toBe(true)
  expect(input).toEqual(before)
}, 60_000)
