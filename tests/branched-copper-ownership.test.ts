import { expect, test } from "bun:test"
import { CopperConflictIndex } from "../lib/copper-conflict-index"
import { routeCopper } from "../lib/vector-scene"
import type { Trace } from "../lib"

test("branch copper can join its net while foreign and unnamed copper still collide", () => {
  const primary: Trace = {
    type: "pcb_trace",
    pcb_trace_id: "primary",
    connection_name: "net",
    source_trace_id: "net",
    route: [
      { route_type: "wire", x: 0, y: 0, layer: "top", width: 0.1 },
      { route_type: "wire", x: 2, y: 0, layer: "top", width: 0.1 },
    ],
  }
  const branch = {
    ...primary,
    pcb_trace_id: "branch",
    connection_name: "branch",
  }
  const foreign = {
    ...branch,
    source_trace_id: "other",
  }
  const unnamed = {
    ...primary,
    connection_name: undefined,
    source_trace_id: undefined,
  }
  const index = new CopperConflictIndex()
  expect(
    index.firstConflict(routeCopper(primary), routeCopper(primary), 0.1),
  ).toBeUndefined()
  expect(
    index.firstConflict(routeCopper(primary), routeCopper(branch), 0.1),
  ).toBeUndefined()
  expect(
    index.firstConflict(routeCopper(branch), routeCopper(primary), 0.1),
  ).toBeUndefined()
  expect(
    index.firstConflict(routeCopper(primary), routeCopper(foreign), 0.1),
  ).toBeDefined()
  expect(
    index.firstConflict(routeCopper(unnamed), routeCopper(unnamed), 0.1),
  ).toBeDefined()
})
