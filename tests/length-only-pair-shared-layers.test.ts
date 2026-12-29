import { expect, test } from "bun:test"
import type { SimpleRouteJson } from "../lib"
import { getSharedLayersOfLengthOnlyPairs } from "../lib/length-only-pairs-of-matched-buses"

/** A strobe pair declared by length only: no trace gap. */
const pairs: NonNullable<SimpleRouteJson["differentialPairs"]> = [
  { connectionNames: ["DQS_P", "DQS_N"], lengthTolerance: 0.127 },
]

test("both legs are offered every layer they share", () => {
  const sharedLayers = getSharedLayersOfLengthOnlyPairs({
    pairs,
    reachableLayers: new Map([
      ["DQS_P", ["inner1", "inner2", "inner3"]],
      ["DQS_N", ["inner2", "inner3", "inner4"]],
    ]),
  })

  expect([...sharedLayers]).toEqual([
    ["DQS_P", ["inner2", "inner3"]],
    ["DQS_N", ["inner2", "inner3"]],
  ])
})

test("a single shared layer is offered to both legs", () => {
  const sharedLayers = getSharedLayersOfLengthOnlyPairs({
    pairs,
    reachableLayers: new Map([
      ["DQS_P", ["inner1", "inner2"]],
      ["DQS_N", ["inner2", "inner3"]],
    ]),
  })

  expect([...sharedLayers]).toEqual([
    ["DQS_P", ["inner2"]],
    ["DQS_N", ["inner2"]],
  ])
})

test("legs that share no layer are reported", () => {
  expect(() =>
    getSharedLayersOfLengthOnlyPairs({
      pairs,
      reachableLayers: new Map([
        ["DQS_P", ["inner1"]],
        ["DQS_N", ["inner3"]],
      ]),
    }),
  ).toThrow(
    "Length-only pair DQS_P and DQS_N has no carrier layer that both legs reach",
  )
})

test("a free leg is offered the one layer its fixed partner runs on", () => {
  // The pipeline gives a leg with a fixed approach the layer its escape ends on.
  const sharedLayers = getSharedLayersOfLengthOnlyPairs({
    pairs,
    reachableLayers: new Map([
      ["DQS_P", ["inner1", "inner2", "inner3"]],
      ["DQS_N", ["inner2"]],
    ]),
  })

  expect([...sharedLayers]).toEqual([
    ["DQS_P", ["inner2"]],
    ["DQS_N", ["inner2"]],
  ])
})

test("a leg that reaches no carrier layer leaves the pair to lane negotiation", () => {
  const sharedLayers = getSharedLayersOfLengthOnlyPairs({
    pairs,
    reachableLayers: new Map([
      ["DQS_P", ["inner1", "inner2"]],
      ["DQS_N", []],
    ]),
  })

  expect(sharedLayers.size).toBe(0)
})
