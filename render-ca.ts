import {BusLanesPipelineSolver} from './lib'
import {loadAm3352Sample,am3352Hash} from './scripts/am3352-samples'
import {validateAm3352OutputShape,validateAm3352Sample} from './scripts/validate-am3352-sample'
import {routedGraphics} from './scripts/snapshot-routed-am3352'
import {getSvgFromGraphicsObject} from 'graphics-debug'
import {gzipSync} from "node:zlib"
import assert from 'node:assert/strict'
const name=process.argv[2]
const {input,metadata}=await loadAm3352Sample(name)
const before=am3352Hash(input)
const solver=new BusLanesPipelineSolver(input,{singleCarrier:{fixedConnections:metadata.powerConnections}})
solver.solve()
assert(solver.solved && !solver.failed)
assert.equal(before,am3352Hash(input))
validateAm3352OutputShape(solver.input,metadata,solver.traces,solver.getOutput())
const v=await validateAm3352Sample(solver.input,metadata,solver.traces)
assert(v.valid&&v.complete&&v.matched&&v.fixedDrc.valid&&v.combinedDrc?.valid&&v.fixedPowerTraces===161&&v.fixedPowerVias===161&&v.fixedPowerPadJoins===161)
console.log(name,solver.iterations,v.valid,v.complete,v.matched)
const {graphics,width,height}=routedGraphics({solver,metadata})
const svg=getSvgFromGraphicsObject(graphics,{includeTextLabels:false,backgroundColor:'#10151b',svgWidth:1800,svgHeight:Math.round(1800*height/width)})
await Bun.write('snaps/'+name+'.svg.gz',gzipSync(svg))
await Bun.write('snaps/'+name+'.json',JSON.stringify(v))
