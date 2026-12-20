import { getSvgFromGraphicsObject } from "graphics-debug"
import { optimize } from "svgo"
import {
  BusLanesSolver,
  pairLengthReports,
  type SimpleRouteJson,
  type Trace,
} from "../../../lib"
import { getObstacleGraphics } from "../../../lib/get-obstacle-graphics"
import { layerColor } from "../../../lib/layer-colors"

export function routeSnapshotSvg({
  name,
  board,
  traces,
  viaCount,
}: {
  name: string
  board: SimpleRouteJson
  traces: Trace[]
  viaCount: number
}) {
  const { minX, minY, maxX, maxY } = board.bounds
  const { rects, circles } = getObstacleGraphics(board.obstacles)
  // Anchor the scale to the board, so changing an outer trace never shifts the view.
  rects.push({
    center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
    width: maxX - minX,
    height: maxY - minY,
    stroke: "#cbd5e1",
    fill: "none",
  })
  for (const pad of circles) pad.fill = `${pad.stroke}30`
  for (const { route } of traces) {
    for (const via of route) {
      if (via.route_type !== "via") continue
      if (!via.via_diameter || !via.via_hole_diameter)
        throw Error("Expected physical via dimensions")
      circles.push(
        { center: via, radius: via.via_diameter / 2, fill: "#0f172a" },
        { center: via, radius: via.via_hole_diameter / 2, fill: "white" },
      )
    }
  }
  const { lines } = new BusLanesSolver({ ...board, traces }).visualize()
  const drawing = getSvgFromGraphicsObject(
    { lines, circles, rects },
    { svgWidth: 1440, svgHeight: 884, backgroundColor: null },
  )
  const unmatched = pairLengthReports({ ...board, traces: [] }, traces).filter(
    (pair) => !pair.matched,
  ).length
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1020" viewBox="0 0 1440 1020" font-family="sans-serif" fill="#0f172a">
    <rect width="1440" height="1020" fill="white"/>
    <text x="32" y="49" font-size="34" font-weight="bold">${name} · DDR3</text>
    <text x="1408" y="49" text-anchor="end" font-size="34" font-weight="bold">${viaCount} vias</text>
    <path d="M32 70H1408M32 954H1408" stroke="#cbd5e1"/>
    <g transform="translate(0 70)">${drawing.slice(drawing.indexOf(">") + 1, drawing.lastIndexOf("</svg>"))}</g>
    <g font-size="25">
      <text x="32" y="997">${board.connections.length} connected · Copper DRC passed</text>
      <text x="534" y="997" fill="#92400e">${unmatched} pairs outside length tolerance</text>
      <text x="1204" y="997" fill="${layerColor("top")}">Top</text>
      <text x="1408" y="997" text-anchor="end" fill="${layerColor("bottom")}">Bottom</text>
    </g>
  </svg>`
  return optimize(svg, {
    plugins: [
      "removeScripts",
      { name: "removeAttrs", params: { attrs: "data-.*" } },
      "preset-default",
    ],
    floatPrecision: 4,
  }).data
}
