import "bun-match-svg"
import { expect, type MatcherResult } from "bun:test"
import { writeFileSync } from "node:fs"
import { basename, dirname, join } from "node:path"
import type { AnyCircuitElement } from "circuit-json"
import { convertCircuitJsonToPcbSvg, type PcbSvgOptions } from "circuit-to-svg"

type PcbSnapshotOptions = {
  testPath: string
  svgOptions?: PcbSvgOptions
  snapshotName?: string
}

// One shared adapter to core's PCB renderer and the existing SVG matcher.
expect.extend({
  async toMatchPcbSnapshot(
    received: unknown,
    { testPath, svgOptions, snapshotName }: PcbSnapshotOptions,
  ): Promise<MatcherResult> {
    if (!Array.isArray(received)) throw Error("Expected Circuit JSON elements")
    const circuit: AnyCircuitElement[] = received
    const svg = convertCircuitJsonToPcbSvg(circuit, {
      showDebugObjects: true,
      ...svgOptions,
    })
    try {
      await expect(svg).toMatchSvgSnapshot(testPath, snapshotName ?? "pcb")
    } catch (error) {
      const name = basename(testPath).replace(/\.test\.tsx?$/, "")
      writeFileSync(
        join(dirname(testPath), "__snapshots__", `${name}-${snapshotName ?? "pcb"}.received.svg`),
        svg,
      )
      throw error
    }
    return { pass: true, message: () => "PCB snapshot matches" }
  },
})

declare module "bun:test" {
  interface Matchers<T = unknown> {
    toMatchPcbSnapshot(options: PcbSnapshotOptions): Promise<MatcherResult>
  }
}
