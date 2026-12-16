import "bun-match-svg"
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { gunzipSync } from "node:zlib"
import {
  validateOriginalEndpointConnectivity,
  validateRoutedCopperDrc,
} from "@tscircuit/fanout-solver"
import { getSvgFromGraphicsObject } from "graphics-debug"
import { optimize } from "svgo"
import {
  BusLanesSolver,
  optimizeRouteVias,
  pairLengthReports,
  type SimpleRouteJson,
  type Trace,
} from "../lib"
import { getObstacleGraphics } from "../lib/get-obstacle-graphics"
import { layerColor } from "../lib/layer-colors"
import { routeAnglesAreConventional } from "../lib/route-angle-validation"
import { nativeValidationSrj } from "./fixtures/expect-completed-routing"

// Saved routes from autorouter #4200. The fixture includes both source notices.
const file = new URL(
  "./fixtures/whole-route-ddr3-vias.json.gz",
  import.meta.url,
)
const {
  boards,
}: { boards: Record<string, SimpleRouteJson & { traces: Trace[] }> } =
  JSON.parse(gunzipSync(readFileSync(file)).toString())

// Both boards use two layers, so one XY position represents one physical drill.
function viaSites(traces: readonly Trace[]) {
  const sites = new Set<string>()
  for (const trace of traces) {
    for (const point of trace.route) {
      if (point.route_type === "via") sites.add(`${point.x},${point.y}`)
    }
  }
  return sites
}

const examples = [
  {
    name: "Allwinner H3 K51",
    fixture: "allwinner-h3-k51",
    connections: 51,
    inputVias: 258,
    maxVias: 212,
  },
  {
    name: "Zynq 7020 Full",
    fixture: "zynq-7020-full",
    connections: 45,
    inputVias: 212,
    maxVias: 174,
  },
]

for (const { name, fixture, connections, inputVias, maxVias } of examples) {
  test(`reduces vias on the complete ${name} DDR3 route`, async (): Promise<void> => {
    const board = boards[fixture]
    const original = structuredClone(board)
    expect(board.layerCount).toBe(2)
    expect(board.connections).toHaveLength(connections)
    expect(board.differentialPairs).toHaveLength(2)
    const before = viaSites(board.traces)
    expect(before.size).toBe(inputVias)

    // Check the complete trace set against the original endpoints.
    const inputSrj = nativeValidationSrj({ ...board, traces: [] })
    const clearance = board.minTraceToPadEdgeClearance
    if (clearance !== 0.1) throw Error("Expected a 0.1 mm clearance rule")
    const validate = (traces: readonly Trace[]) => {
      const routedSrj = nativeValidationSrj({ ...board, traces: [...traces] })
      const native = { inputSrj, routedSrj }
      const result = validateOriginalEndpointConnectivity(native)
      return (
        result.valid &&
        result.connectedConnectionCount === connections &&
        validateRoutedCopperDrc({ ...native, clearance }).valid
      )
    }
    expect(validate(board.traces)).toBe(true)
    const optimized = optimizeRouteVias(board, {
      // Spend a larger, deterministic budget on the offline snapshots.
      maxIterations: 5_000,
      gridStep: board.minTraceWidth / 2,
      maxCandidates: 512,
      searchPadding: 2.5,
      validate,
    })
    expect(board).toEqual(original)
    expect(validate(optimized)).toBe(true)
    expect(optimized).toHaveLength(board.traces.length)

    // These inputs already exceed the pair length limits. The via pass
    // must preserve each pair exactly, including its original skew.
    const pairs = new Set(
      board.differentialPairs?.flatMap((pair) => pair.connectionNames),
    )
    for (const [index, trace] of board.traces.entries()) {
      const next = optimized[index]
      expect(next.connection_name).toBe(trace.connection_name)
      expect(next.route[0]).toEqual(trace.route[0])
      expect(next.route.at(-1)).toEqual(trace.route.at(-1))
      if (routeAnglesAreConventional([trace]))
        expect(routeAnglesAreConventional([next])).toBe(true)
      if (trace.isFixed || pairs.has(trace.connection_name ?? "")) {
        expect(next).toEqual(trace)
      }
    }
    const after = viaSites(optimized)
    expect([...after].every((site) => before.has(site))).toBe(true)
    expect(after.size).toBeLessThan(before.size)
    expect(after.size).toBeLessThanOrEqual(maxVias)
    await expect(
      routeSnapshotSvg(name, board, optimized, after.size),
    ).toMatchSvgSnapshot(import.meta.path, fixture)
  }, 30_000)
}

function routeSnapshotSvg(
  name: string,
  board: SimpleRouteJson,
  traces: Trace[],
  viaCount: number,
) {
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
