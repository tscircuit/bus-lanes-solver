import { distance } from "@tscircuit/math-utils"
import type { Terminal, Wire } from "../types"
import { JOIN_TOLERANCE_MM } from "./constants"

export function containsTerminal(wire: Wire, terminal: Terminal): boolean {
  return (
    (terminal.layers ?? [terminal.layer]).includes(wire.layer) &&
    distance(wire, terminal) <= JOIN_TOLERANCE_MM
  )
}
