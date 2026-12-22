import {
  buildSurfaceChannelGrid as buildGrid,
  type SurfaceChannelGrid,
} from "@tscircuit/solver-utils/connection-tree-routing/internals"
import type { SimpleRouteJson, Connection } from "./types"
import { signalWidth } from "./repair-bus-dogbones"
export type { SurfaceChannelGrid }

export function buildSurfaceChannelGrid(params: {
  input: SimpleRouteJson
  connections: Connection[]
  alignLaunches?: boolean
  signalLayers?: ReadonlySet<string>
  fine?: boolean
}): SurfaceChannelGrid | null {
  return buildGrid({
    ...params,
    traceWidth: (connection) => signalWidth(params.input, connection),
  })
}
