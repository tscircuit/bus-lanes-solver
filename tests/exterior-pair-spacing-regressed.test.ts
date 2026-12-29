import { expect, test } from "bun:test"
import { exteriorPairSpacingRegressed } from "../lib/exterior-pair-spacing"

const report = (params: {
  matched: boolean
  maxExteriorEdgeGapMm?: number
  separatedExteriorLengthMm?: number
}) => ({
  connectionNames: ["p", "n"] satisfies [string, string],
  applicable: true,
  maxSamplingErrorMm: 0,
  maxExteriorEdgeGapMm: 0,
  separatedExteriorLengthMm: 0,
  ...params,
})

test("a candidate may keep a pair's accepted separation but never widen or lengthen it", () => {
  const incumbent = [
    report({ matched: true }),
    report({
      matched: false,
      maxExteriorEdgeGapMm: 0.9,
      separatedExteriorLengthMm: 0.7,
    }),
  ]
  const regressed = (candidate: typeof incumbent) =>
    exteriorPairSpacingRegressed({ incumbent, candidate })

  expect(regressed(incumbent)).toBe(false)
  expect(
    regressed([
      incumbent[0],
      report({
        matched: false,
        maxExteriorEdgeGapMm: 0.5,
        separatedExteriorLengthMm: 0.2,
      }),
    ]),
  ).toBe(false)
  expect(regressed([incumbent[0], report({ matched: true })])).toBe(false)
  expect(
    regressed([
      incumbent[0],
      report({
        matched: false,
        maxExteriorEdgeGapMm: 0.9,
        separatedExteriorLengthMm: 0.8,
      }),
    ]),
  ).toBe(true)
  expect(
    regressed([
      incumbent[0],
      report({
        matched: false,
        maxExteriorEdgeGapMm: 1.0,
        separatedExteriorLengthMm: 0.7,
      }),
    ]),
  ).toBe(true)
  expect(
    regressed([
      report({
        matched: false,
        maxExteriorEdgeGapMm: 0.1,
        separatedExteriorLengthMm: 0.01,
      }),
      incumbent[1],
    ]),
  ).toBe(true)
})
