import type { BankContext } from "./find-via-rows"
import { sharesPad } from "./opposed-leads"
import { packageBank } from "./route-bus-bank"
import type { SimpleRouteJson, Point } from "./types"
import { turnClearance } from "./turned-bus-runs"
import { row, type CornerRow } from "./corner-rows"

type Bank = BankContext
export interface AdjacentEdges {
  wrap: Bank
  turn: CornerRow
  through: Bank
  pair: CornerRow[]
  outside: Bank
  banks: Bank[]
}
function aligned(bank: Bank, key: keyof Point): boolean {
  return bank.pins.every((p) => p.to[key] === bank.pins[0].to[key])
}
export function columns(bank: Bank): number[] {
  return [...new Set(bank.pins.map((p) => +p.from.x.toFixed(6)))].sort(
    (a, b) => a - b,
  )
}
function adjacentPair(banks: Bank[]): { left: Bank; right: Bank } | undefined {
  for (const left of banks) {
    const end = left.pins.at(-1)!.to
    const right = banks.find((bank) => {
      const start = bank.pins[0].to
      return (
        bank.pins.length === left.pins.length &&
        start.y === end.y &&
        Math.abs(start.x - end.x - left.pitch) < 1e-6
      )
    })
    if (right) return { left, right }
  }
}

function entering(bank: Bank): boolean {
  const { pins, pitch } = bank
  const start = pins[0].to
  return (
    aligned(bank, "y") &&
    pins.every(
      ({ from, to }, i) =>
        from.y < to.y && Math.abs(to.x - start.x - i * pitch) < 1e-6,
    )
  )
}

// Two adjacent edge banks can turn together through the body of the
// package. End the fan one bank width inside the edge on the drill grid.
function inside(bank: Bank): CornerRow {
  const { pins, pitch } = bank
  const { x, y } = pins[0].to
  const level = (Math.round(y / pitch) - pins.length - 1) * pitch
  return row(bank, "y", level, x, pitch)
}

// A wide row wrapping three sides and a crossing row share a corner.
// Exit on the outside of the corner, leaving room for both turns.
function around(bank: Bank): CornerRow {
  const { pins, pitch } = bank
  const x = Math.min(...pins.map((p) => p.to.x))
  const y = Math.min(...pins.map((p) => p.to.y))
  const lead = turnClearance(bank)
  return row(
    bank,
    "y",
    Math.round(y - (pins.length + 2) * pitch - 2 * lead),
    Math.floor(x - lead),
    -pitch,
  )
}
export function adjacentEdges(
  requests: SimpleRouteJson[],
): AdjacentEdges | undefined {
  const banks: Bank[] = []
  for (const input of requests) {
    const bank = packageBank(input)
    if (!bank) return
    banks.push(bank)
  }
  const enteringEdge = banks
    .filter(entering)
    .sort((a, b) => a.pins[0].to.x - b.pins[0].to.x)
  const pair = adjacentPair(enteringEdge)
  if (!pair) return
  const { left, right } = pair
  const wrap = banks.find(
    (b) =>
      columns(b).length === 1 &&
      b.pins[0].from.x < b.pins[0].to.x &&
      b.pins[0].to.x < b.pins.at(-1)!.to.x &&
      b.pins.some(
        (p) => p.to.y < Math.min(b.pins[0].to.y, b.pins.at(-1)!.to.y),
      ),
  )
  if (!wrap) return
  const turn = banks.find(
    (b) =>
      b !== wrap &&
      sharesPad(b, wrap) &&
      b.pins[0].from.y < b.pins[0].to.y &&
      b.pins[0].to.x > b.pins.at(-1)!.to.x &&
      b.pins.every((p) => p.from.y === b.pins[0].from.y),
  )
  if (!turn) return
  const through = banks.find(
    (b) =>
      aligned(b, "x") &&
      b.pins[0].to.x < left.pins[0].to.x &&
      b.pins.length >= left.pins.length &&
      b.pins.every((p) => p.from.y < wrap.pins[0].to.y),
  )
  if (!through) return
  const outside = banks.find(
    (b) =>
      aligned(b, "y") &&
      b.pins[0].to.y < through.pins[0].to.y &&
      b.pins[0].to.x > left.pins[0].to.x &&
      b.pins.every((p) => p.from.x < left.pins[0].to.x && p.from.y < p.to.y) &&
      new Set(b.pins.map((p) => p.from.y.toFixed(6))).size === 2,
  )
  if (!outside) return
  return {
    wrap,
    turn: around(turn),
    through,
    pair: [inside(left), inside(right)],
    outside,
    banks,
  }
}
