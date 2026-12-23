import { viaTravel } from "./trace-length"
import {
  getCopperLayerNames,
  getRouteViaSpanLayers,
} from "@tscircuit/fanout-solver"
import { getSegmentIntersection } from "@tscircuit/math-utils"
import { distance, pointSegmentDistanceToPoints } from "./geometry"
import { MinHeap } from "./min-heap"
import type {
  BusLengthMatchingPath,
  ConnectionName,
  SimpleRouteJson,
  Terminal,
  Trace,
  Wire,
} from "./types"

/** Completed references may no longer have an active routing connection. */
export function getSignalPathEndpoints({
  input,
  path,
}: {
  input: SimpleRouteJson
  path: BusLengthMatchingPath
}): { connectionName: ConnectionName; from: Terminal; to: Terminal } {
  if (path.from && path.to)
    return { connectionName: path.connectionName, from: path.from, to: path.to }
  const connection = input.connections.find(
    (member) => member.name === path.connectionName,
  )
  const from = connection?.pointsToConnect.find(
    (point) => point.pcb_port_id === path.pcbPortIds?.[0],
  )
  const to = connection?.pointsToConnect.find(
    (point) => point.pcb_port_id === path.pcbPortIds?.[1],
  )
  if (!from || !to || from === to)
    throw Error("Timing path endpoints must belong to the routed connection")
  return { connectionName: path.connectionName, from, to }
}

type CopperNodeId = number
interface CopperGraph {
  points: Terminal[]
  links: Map<CopperNodeId, number>[]
  delay?: PropagationDelay
}

function getOrAddCopperNode(graph: CopperGraph, point: Terminal): CopperNodeId {
  const found = graph.points.findIndex(
    (other) => other.layer === point.layer && distance(other, point) < 1e-8,
  )
  if (found >= 0) return found
  graph.points.push(point)
  graph.links.push(new Map())
  return graph.points.length - 1
}

function connectCopper({
  graph,
  fromNode,
  toNode,
  lengthMm,
}: {
  graph: CopperGraph
  fromNode: CopperNodeId
  toNode: CopperNodeId
  lengthMm: number
}): void {
  if (fromNode === toNode) return
  let weight = lengthMm
  if (graph.delay) {
    const a = graph.points[fromNode]
    const b = graph.points[toNode]
    const rate =
      a.layer === b.layer
        ? graph.delay.psPerMm[a.layer]
        : graph.delay.viaPsPerMm
    if (!Number.isFinite(rate) || rate <= 0)
      throw Error("Expected a positive finite propagation delay")
    weight *= rate
    if (a.layer !== b.layer) weight += graph.delay.viaTransitionPs ?? 0
  }
  graph.links[fromNode].set(
    toNode,
    Math.min(graph.links[fromNode].get(toNode) ?? Infinity, weight),
  )
  graph.links[toNode].set(
    fromNode,
    Math.min(graph.links[toNode].get(fromNode) ?? Infinity, weight),
  )
}

type CopperWireSegment = [Wire, Wire]

function addTraceCopper({
  input,
  traces,
  connectionName,
  graph,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  connectionName: ConnectionName
  graph: CopperGraph
}): CopperWireSegment[] {
  const segments: CopperWireSegment[] = []
  const physicalLayers = getCopperLayerNames(input.layerCount)
  const sourceTraceId = input.connections.find(
    (connection) => connection.name === connectionName,
  )?.source_trace_id
  for (const trace of traces) {
    if (
      trace.connection_name !== connectionName &&
      trace.source_trace_id !== connectionName &&
      (!sourceTraceId || trace.source_trace_id !== sourceTraceId)
    )
      continue
    for (const [index, point] of trace.route.entries()) {
      if (point.route_type === "via") {
        if (graph.delay && !input.layerDepths)
          throw Error("Via delay requires copper layer depths")
        const span = getRouteViaSpanLayers({
          fromLayer: point.from_layer,
          toLayer: point.to_layer,
          layers: point.layers,
          layerNames: physicalLayers,
          allowBlindAndBuriedVias: input.allowBlindAndBuriedVias ?? false,
        })
        // Connect the barrel in stack order so a branch can enter on any layer.
        const layers = physicalLayers.filter((layer) => span.includes(layer))
        const nodes = layers.map((layer) =>
          getOrAddCopperNode(graph, { ...point, layer }),
        )
        // Adjacent edges suffice for distance. With a fixed transition
        // delay, link each tap directly so the barrel is charged only once.
        for (let i = 1; i < nodes.length; i++) {
          const first = graph.delay?.viaTransitionPs ? 0 : i - 1
          for (let start = first; start < i; start++) {
            connectCopper({
              graph,
              fromNode: nodes[start],
              toNode: nodes[i],
              lengthMm: viaTravel({
                input,
                fromLayer: layers[start],
                toLayer: layers[i],
              }),
            })
          }
        }
        continue
      }
      getOrAddCopperNode(graph, point)
      const previous = trace.route[index - 1]
      if (previous?.route_type === "wire" && previous.layer === point.layer)
        segments.push([previous, point])
    }
  }
  return segments
}

function connectWireCopper(
  graph: CopperGraph,
  segments: CopperWireSegment[],
): void {
  // Real T junctions and same-net crossings split both wires at their actual
  // intersection. A zero-cost link to a remote segment endpoint would shorten it.
  for (const [index, [a, b]] of segments.entries()) {
    for (const [c, d] of segments.slice(index + 1)) {
      if (a.layer !== c.layer) continue
      const intersection = getSegmentIntersection(a, b, c, d)
      if (intersection)
        getOrAddCopperNode(graph, { ...intersection, layer: a.layer })
    }
  }
  for (const [a, b] of segments) {
    const span = distance(a, b)
    if (span < 1e-8) continue
    const onSegment: CopperNodeId[] = []
    for (const [node, point] of graph.points.entries()) {
      if (
        point.layer === a.layer &&
        pointSegmentDistanceToPoints(point, a, b) < 1e-8
      )
        onSegment.push(node)
    }
    onSegment.sort(
      (left, right) =>
        distance(a, graph.points[left]) - distance(a, graph.points[right]),
    )
    for (let index = 1; index < onSegment.length; index++) {
      const first = onSegment[index - 1]
      const second = onSegment[index]
      connectCopper({
        graph,
        fromNode: first,
        toNode: second,
        lengthMm: distance(graph.points[first], graph.points[second]),
      })
    }
  }
}

function shortestCopperPathLength({
  graph,
  start,
  end,
}: {
  graph: CopperGraph
  start: CopperNodeId
  end: CopperNodeId
}): number | null {
  const queue = new MinHeap<{ node: CopperNodeId; f: number }>()
  const shortest = new Map<CopperNodeId, number>([[start, 0]])
  queue.push({ node: start, f: 0 })
  while (queue.length) {
    const current = queue.pop()
    if (current.f !== shortest.get(current.node)) continue
    if (current.node === end) return current.f
    for (const [next, weight] of graph.links[current.node]) {
      const candidate = current.f + weight
      if (candidate >= (shortest.get(next) ?? Infinity)) continue
      shortest.set(next, candidate)
      queue.push({ node: next, f: candidate })
    }
  }
  return null
}

export interface PropagationDelay {
  psPerMm: Record<Wire["layer"], number>
  viaPsPerMm: number
  /** Additional delay per traversed barrel, independent of span. */
  viaTransitionPs?: number
}

/** Shortest connected pad-to-pad path in board-world mm, or picoseconds
 * with a propagation model. Branch stubs do not contribute to the path.
 * Via travel requires the physical copper layer depths. */
export function measureSignalPath({
  delay,
  input,
  traces,
  connectionName,
  from,
  to,
}: {
  input: SimpleRouteJson
  traces: Trace[]
  connectionName: ConnectionName
  from: Terminal
  to: Terminal
  delay?: PropagationDelay
}): number | null {
  const viaTransitionPs = delay?.viaTransitionPs ?? 0
  if (!Number.isFinite(viaTransitionPs) || viaTransitionPs < 0)
    throw Error("Invalid via delay")
  const graph: CopperGraph = { points: [], links: [], delay }
  const segments = addTraceCopper({ input, traces, connectionName, graph })
  const start = getOrAddCopperNode(graph, from)
  const end = getOrAddCopperNode(graph, to)
  connectWireCopper(graph, segments)
  return shortestCopperPathLength({ graph, start, end })
}
