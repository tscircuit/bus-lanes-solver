import type { SimpleRouteJson as FanoutSimpleRouteJson } from "@tscircuit/capacity-autorouter"
import type { FanoutSimplifiedPcbTrace } from "@tscircuit/fanout-solver"
import type { SimpleRouteJson, Trace } from "./types"

/** Serialize native single-layer terminals to the Fanout SRJ boundary.
 * Coordinates, widths and physical via layers stay in board-world mm.
 * The native terminal's redundant layer list does not change its pad layer. */
export function getFanoutValidationSrj(
  input: Omit<SimpleRouteJson, "traces"> & {
    traces?: Array<Trace | FanoutSimplifiedPcbTrace>
  },
): FanoutSimpleRouteJson {
  return {
    ...input,
    // Equal-axis ovals are circles, whose corner clearance differs from
    // the rectangular envelope used for other native ovals.
    obstacles: input.obstacles.map((obstacle) => {
      if (
        obstacle.type !== undefined &&
        obstacle.type !== "rect" &&
        obstacle.type !== "oval"
      ) {
        throw new Error(
          "Fanout validation requires rectangular or circular pad obstacles",
        )
      }
      return {
        ...obstacle,
        type: "rect" as const,
        ...(obstacle.type === "oval" && obstacle.width === obstacle.height
          ? { shape: "circle" as const }
          : {}),
      }
    }),
    connections: input.connections.map((connection) => ({
      ...connection,
      pointsToConnect: connection.pointsToConnect.map(
        ({ layers, ...point }) => point,
      ),
    })),
    traces: input.traces?.map((trace) => ({
      ...trace,
      connection_name:
        trace.connection_name ??
        ("source_trace_id" in trace ? trace.source_trace_id : undefined) ??
        trace.pcb_trace_id,
    })),
  }
}
