import type { SimpleRouteJson } from "../../lib/types"

type Position = readonly [x: number, y: number]

interface Net {
  name: string
  /** Pad of the controller. */
  from: Position
  /** Pad of the memory. */
  to: Position
}

const LAYERS = ["top", "inner1", "inner2", "inner3", "inner4", "bottom"]
const SIGNAL_LAYERS = LAYERS.filter((layer) => layer !== "inner1")

const PAIRS: { name: string; from: Position[]; to: Position[] }[] = [
  {
    name: "udqs",
    from: [
      [5.04, -0.7],
      [5.54, -1.2],
    ],
    to: [
      [16.54, -1.45],
      [16.54, -0.65],
    ],
  },
  {
    name: "ldqs",
    from: [
      [2.54, -2.2],
      [2.04, -1.7],
    ],
    to: [
      [13.34, -3.85],
      [13.34, -4.65],
    ],
  },
  {
    name: "clk",
    from: [
      [1.54, -2.2],
      [1.04, -2.2],
    ],
    to: [
      [13.34, 0.95],
      [13.34, 1.75],
    ],
  },
]

const grid = (start: number, pitch: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => +(start + i * pitch).toFixed(3))

/** Three pairs between a controller and a memory whose first via sites put one
 * pair in the direct path of another. The data lanes share a bus with the
 * strobe pairs. */
export function createBlockedPairsBoard(dataLanes: Net[] = []): SimpleRouteJson {
  const input: SimpleRouteJson = {
    layerCount: LAYERS.length,
    minTraceWidth: 0.089,
    minTraceToPadEdgeClearance: 0.089,
    minViaPadDiameter: 0.28,
    minViaHoleDiameter: 0.15,
    minViaHoleEdgeToViaHoleEdgeClearance: 0.1,
    bounds: { minX: -5, maxX: 22, minY: -10, maxY: 10 },
    obstacles: [],
    connections: [],
    buses: [],
    differentialPairs: [],
  }
  const addPackage = (params: {
    componentId: string
    columns: number[]
    rows: number[]
    padSize: number
    layer?: string
  }): void => {
    const { componentId, columns, rows, padSize, layer = "top" } = params
    for (const x of columns)
      for (const y of rows)
        input.obstacles.push({
          type: "rect",
          shape: "circle",
          componentId,
          center: { x, y },
          width: padSize,
          height: padSize,
          layers: [layer],
          connectedTo: [`${componentId}:${x},${y}`],
        })
  }
  addPackage({
    componentId: "controller",
    columns: grid(-2.96, 0.5, 18),
    rows: grid(-2.2, 0.5, 18),
    padSize: 0.23,
  })
  addPackage({
    componentId: "memory",
    columns: [11.74, 12.54, 13.34, 16.54, 17.34, 18.14],
    rows: grid(-5.45, 0.8, 16),
    padSize: 0.4,
  })
  // This decoupling capacitor blocks the closest via sites of the clock pair.
  addPackage({
    componentId: "capacitor",
    columns: [1.29],
    rows: [-1.52, -0.88],
    padSize: 0.4,
    layer: "bottom",
  })
  const addConnection = ({ name, from, to }: Net): void => {
    const createPad = (componentId: string, [x, y]: Position) => ({
      x,
      y,
      layer: "top",
      pcb_port_id: `${componentId}:${x},${y}`,
    })
    input.connections.push({
      name,
      pointsToConnect: [
        createPad("controller", from),
        createPad("memory", to),
      ],
    })
  }
  for (const { name, from, to } of PAIRS) {
    const connectionNames: [string, string] = [`${name}+`, `${name}-`]
    connectionNames.forEach((connectionName, i) =>
      addConnection({ name: connectionName, from: from[i], to: to[i] }),
    )
    input.differentialPairs!.push({
      connectionNames,
      lengthTolerance: 0.254,
      traceGap: 0.089,
      maxUncoupledLength: 7.5,
    })
    input.buses!.push({
      busId: name,
      connectionNames,
      allowedLayers: SIGNAL_LAYERS,
      maxLengthSkew: name === "clk" ? undefined : 1.27,
    })
  }
  for (const lane of dataLanes) addConnection(lane)
  input.buses!.push({
    busId: "data",
    connectionNames: [
      ...["udqs+", "udqs-", "ldqs+", "ldqs-"],
      ...dataLanes.map((lane) => lane.name),
    ],
    allowedLayers: SIGNAL_LAYERS,
    maxLengthSkew: 2.54,
  })
  return input
}
