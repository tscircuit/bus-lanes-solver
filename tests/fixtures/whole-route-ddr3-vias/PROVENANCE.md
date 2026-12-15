# Completed DDR3 routes for via optimization

The two gzipped SimpleRouteJson files contain the connections, pads, design
rules and starting copper for the following two-layer boards.

| Fixture | Board source | License |
| --- | --- | --- |
| `allwinner-h3-k51` | [KiCadRoutingTools, awx](https://github.com/drandyhaas/KiCadRoutingTools/tree/2e319092d1ae645f12d1c601f8d4a049ca7885cd/awx) | [MIT](allwinner-h3-k51.LICENSE.txt) |
| `zynq-7020-full` | [ZYNQ7010-7020_AD9363](https://github.com/kangyuzhe666/ZYNQ7010-7020_AD9363) | [Apache 2.0](zynq-7020-full.LICENSE.txt) |

The fixtures were captured from [the autorouter DDR3 tests at b31e8d1](https://github.com/tscircuit/tscircuit-autorouter/blob/b31e8d1bdb6d2aa6013b9c9f1701e0050827619e/tests/fixtures/runWholeRouteDdr3Benchmark.ts)
with Bun 1.3.14 on macOS arm64. Bus Lanes 0.0.85 routed both data groups
and Pipeline 9 completed the remaining connections. For each case, the
export preserved `runWholeRouteDdr3Benchmark`'s `inputSrj` and set `traces`
to `combinePreloadedAndRoutedTraces(inputSrj.traces ?? [], routedTraces)`.
Keeping these inputs fixed isolates via count changes from the original solve.

H3 uses the original route. On Zynq the native copper check found a
0.099925 mm gap between `source_trace_17` and `source_trace_33` against a
0.100 mm rule. Before capture, a single-layer Bus Lanes reroute between
vertices 15 and 16 of `source_trace_17_0` added one bottom-layer bend at
(-7.966605592450826, -7.405522807537175) mm. The gap increased to
0.105582 mm. All via sites, widths, pins and clearance rules stayed the same.

The snapshots count physical drills on connected, clearance-checked
copper. Both inputs already exceed the 0.5 mm length difference limit for
both differential pairs. The byte routing phases have no declared bus length constraints in these
exports. This comparison does not establish DDR3 timing compliance.
