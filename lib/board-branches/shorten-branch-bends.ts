import { shortenBranchBends as shortenRoutingBranchBends } from "@tscircuit/solver-utils/connection-tree-routing/internals"
import { getConnectionCopperOwners } from "../get-connection-copper-owners"
import type { SimpleRouteJson, Trace } from "../types"
import type { BoardTrees } from "./connection-trees"

export function shortenBranchBends(options: {
  input: SimpleRouteJson
  traces: Trace[]
  fixedCount: number
  treeByName: BoardTrees["treeByName"]
}): void {
  shortenRoutingBranchBends({
    ...options,
    getCopperOwners: (connection) =>
      getConnectionCopperOwners({ input: options.input, connection }),
  })
}
