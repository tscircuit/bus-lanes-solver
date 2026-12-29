import type { ViaRow } from "./project-via-rows"
import type { LandingChoice } from "./shared-landing-candidates"

// Move a row as a unit along the approach diagonal. Allow a wire-width
// on either side of the diagonal to clear the adjacent pad channel.
export function* nudgeViaRow({
  choice,
  step,
  reach,
}: {
  choice: LandingChoice
  step: number
  reach: number
}): Generator<ViaRow> {
  const { links, plan } = choice
  const first = links[0].site
  const last = links.at(-1)!.site
  const vertical = Math.abs(last.y - first.y) > Math.abs(last.x - first.x)
  const heading =
    (Math.round(
      (Math.atan2(last.y - first.y, last.x - first.x) * 4) / Math.PI,
    ) +
      6) %
    8
  const launch = plan.traces[0].route[0]
  const dx = Math.sign(launch.x - first.x)
  const dy = Math.sign(launch.y - first.y)
  const center = { x: (first.x + last.x) / 2, y: (first.y + last.y) / 2 }
  for (let run = 1; run * step <= reach + 1e-6; run++) {
    for (const delta of [0, 1, -1]) {
      const x = dx * step * (run + (vertical ? 0 : delta))
      const y = dy * step * (run + (vertical ? delta : 0))
      const paths = links.map(({ site }) => [{ x: site.x + x, y: site.y + y }])
      yield {
        center: { x: center.x + x, y: center.y + y },
        heading,
        paths,
        length: 0,
        straight: false,
      }
    }
  }
}
