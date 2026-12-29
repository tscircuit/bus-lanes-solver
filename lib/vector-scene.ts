import {
  VectorScene as RoutingVectorScene,
  type Copper,
} from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { getConnectionCopperOwners } from "./get-connection-copper-owners"
import type { Connection, SimpleRouteJson } from "./types"

export {
  type Copper,
  fixedCopper,
  routeCopper,
  clearanceToCopper,
  clearanceToRect,
  copperTooClose,
  type PreparedCopper,
  prepareCopper,
  copperTooClosePrepared,
} from "@tscircuit/solver-utils/connection-tree-routing/internals"

export class VectorScene extends RoutingVectorScene {
  constructor(
    input: SimpleRouteJson,
    connection: Connection,
    width: number,
    all: Copper[],
  ) {
    super(input, {
      connection,
      width,
      all,
      owners: getConnectionCopperOwners({ input, connection }),
    })
  }
}
