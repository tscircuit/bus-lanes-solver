import type { SimpleRouteJson, Point, Terminal, Trace } from "../types"
import type { BankContext } from "../find-via-rows"
import type { PlacedBank } from "../nearby-banks"
import type { SiteSearch } from "../route-site-row"
import type { Field as CutField } from "./cuts"
export type {
  SimpleRouteJson,
  Point,
  Terminal,
  Trace,
  BankContext,
  PlacedBank,
  SiteSearch,
}
export interface Setup {
  input: SimpleRouteJson
  requests: SimpleRouteJson[]
}
// Quarter-pitch coordinates relative to the center of the first pad row.
export type XY = number[]
export interface BallField extends Setup {
  x: number
  y: number
  width: number
  height: number
  pitch: number
  grid: Map<number, BankContext["pins"][number]>
  interior: number[]
  bridges: number[][]
  banks: BankContext[]
  origin: Point
  unit: number
  frame: { west: number; east: number; north: number; south: number }
}
export interface Pin {
  // Indices into BallField.banks and its ordered pins.
  i: number
  j: number
  pad: XY
  site: XY
  gate?: boolean
}
export interface Leg extends Pin {
  path: XY[]
  root?: XY
}
export interface Keepout {
  site?: XY | null
  path: XY[]
  root?: XY
}
export interface Span {
  // Bank index, first half-pitch cell and signed step between neighboring cells.
  i: number
  a: number
  d: number
  inside: number[][]
}
export type Walks = Map<number, number[]>
export type Cut = { rows: Span[]; field: CutField; paths: Walks }
export type Search = {
  margin?: number
  limit?: number
  passes?: number
  modes?: { fromPads: boolean; dense: boolean; rotate: number }[]
  wall?: (x: number, y: number) => boolean
  attempts?: number
  step?: number
  bounds?: Point[]
}
export type FanOptions = {
  allowSiblingDrills?: boolean
  fixed?: Keepout[]
  allowInterior?: boolean
  out?: (x: number, y: number) => boolean
  passes?: number
  expansions?: number
  dense?: boolean[]
  fromPads?: boolean[]
  rotations?: number[]
  heuristic?: number
}
export type Rail = {
  bank: BankContext
  i: number
  sites: Point[]
  approaches: Point[][]
  horizontal: boolean
  origin: XY
}
export type PackageRows = {
  through: Pin[]
  edge: Pin[]
  adjacent: Pin[]
  branches: Pin[][]
  arms: Pin[][]
  cross: Pin[]
  straight: Pin[]
  tap: Pin[]
}
export type ColumnEnds = {
  adjacent: Pin[]
  main: Pin[]
  other: Pin[]
  down: Pin[]
  tap: Pin[]
  direct: Leg[]
  fold: Leg[]
  edge: Leg[]
  branches: Leg[][]
  returnDepth: number[]
  arms: Pin[][]
  returnRow: Leg[]
  crossRow: Leg[]
  outerRow: Leg[]
  first: number
}
export type Subgroups = {
  column: Pin[]
  top: Pin[]
  outer: Pin[]
  upperTap: Pin[][]
  rows: Pin[][]
  southTap: Pin[][]
}
export type BranchEnds = {
  columnRail: Leg[]
  outerRail: Leg[]
  upperRail: Leg[]
  upper: Leg[][]
  pair: Leg[][]
  paths: Map<number, XY[]>
}
export type Split = { direct: Leg[]; cross: Leg[]; left: Leg[]; right: Leg[] }
export type Shelf = {
  gates: Leg[]
  side: Leg[]
  tail: Leg
  k: number
  primary: Leg[]
  secondary: Leg[]
}
export type Locks = { shapes: Leg[]; wrap: Leg[]; direct: Leg[] }
