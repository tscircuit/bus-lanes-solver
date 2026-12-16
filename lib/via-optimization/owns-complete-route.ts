import type { Connection, Trace } from "../types"
import { containsTerminal } from "./contains-terminal"

export function ownsCompleteRoute(
  trace: Trace,
  connection: Connection,
): boolean {
  const first = trace.route[0]
  const last = trace.route.at(-1)
  if (first?.route_type !== "wire" || last?.route_type !== "wire") return false
  const [a, b] = connection.pointsToConnect
  return (
    (containsTerminal(first, a) && containsTerminal(last, b)) ||
    (containsTerminal(first, b) && containsTerminal(last, a))
  )
}
