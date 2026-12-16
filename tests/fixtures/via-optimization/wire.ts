import type { Wire } from "../../../lib/types"

export const wire = ([x, y]: [number, number], layer = "top"): Wire => ({
  route_type: "wire",
  x,
  y,
  layer,
  width: 0.15,
})
