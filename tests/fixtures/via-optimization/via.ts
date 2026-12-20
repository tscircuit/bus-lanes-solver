import type { Via } from "../../../lib/types"

export const via = (
  [x, y]: [number, number],
  fromLayer: "top" | "bottom",
): Via => ({
  route_type: "via",
  x,
  y,
  from_layer: fromLayer,
  to_layer: fromLayer === "top" ? "bottom" : "top",
  via_diameter: 0.3,
  via_hole_diameter: 0.15,
})
