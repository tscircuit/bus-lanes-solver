import {
  fromDenseRow,
  rotateRow,
  fromPad,
  fromDensePad,
  rotatePad,
} from "./project"
import { type ConnectorRows, connectorPads } from "./crossbar"
import type { RepairedBusDogbones } from "../repair-bus-dogbones"
import type { SimpleRouteJson, Search } from "./model"
import { finishBanks } from "../route-field-banks"

// The two facing banks compete for the same opening. Reserve their via
// rows together so neither approach can block the other one's pads.
export function* finishConnectorRows({
  input,
  bundle,
}: {
  input: SimpleRouteJson
  bundle: ConnectorRows
}): Generator<void, RepairedBusDogbones | undefined> {
  const {
    innerFacing: inner,
    outerFacing: outer,
    southRail,
    cornerTap,
  } = bundle.rails
  const { placed } = bundle
  const basic: Search = {
    modes: [fromDenseRow, rotateRow, fromPad],
    passes: 131,
    limit: 8600000,
    margin: 18,
  }
  if (!(yield* bundle.project(southRail, basic))) return
  if (!(yield* bundle.project(cornerTap, { ...basic, margin: 17 }))) return

  const sites = [...bundle.sites(inner), ...bundle.sites(outer)]
  const from = [...connectorPads(inner), ...connectorPads(outer)]
  const paths = yield* bundle.route({
    from,
    sites,
    options: {
      margin: 18,
      modes: [fromPad, rotateRow, fromDenseRow, fromDensePad, rotatePad],
      passes: 80,
      limit: 3800000,
    },
  })
  if (!paths) return
  const split = inner.sites.length
  if (!bundle.add(inner, paths.slice(0, split))) return
  if (!bundle.add(outer, paths.slice(split))) return
  return finishBanks(
    input,
    placed.map(({ plan }) => plan),
  )
}
