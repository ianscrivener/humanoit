import assert from 'node:assert/strict'
import test from 'node:test'
import {lipVerdict,responseAt,solveField} from '../../scripts/fit/lip-color/field.mjs'
import {measureChromaProbes} from '../../scripts/fit/render-lab/chroma-probes.mjs'
import {solveLipChroma} from '../../scripts/fit/lip-color/solve.mjs'

const support={a:1,b:0,c:0,d:1,det:1}
function fixture({sides=false,reverse=false}={}){
  const rows=[]
  for(let k=0;k<(sides?2:1);k++)for(let which=0;which<2;which++){
    for(let i=0;i<100;i++)for(let j=0;j<3;j++){
      const x=(i-48)*.35,sign=which?-1:1
      rows.push({k,which,x,y:-64+sign*(2+j/5),z:120,roll:sign*.48,
        triangle:rows.length,u:.2,v:.25,facing:.91,ev:.1,quality:1,
        goal:[(reverse&&k?-1:1)*sign*.2,.05],response:support})
    }
  }
  return rows
}

test('a known pair of signed residuals stays on the correct half through a spatial holdout',()=>{
  const rows=fixture({sides:true})
  const fit=solveField(rows)
  assert.ok(fit.samples.length>1000)
  assert.deepEqual(lipVerdict(fit.report.forecast),{pass:true,limited:[]})
  for(const s of fit.samples){
    assert.ok(Math.abs(s.logRG-(rows[s.triangle].which?-.2:.2))<1e-8)
    assert.ok(Math.abs(s.logBG-.05)<1e-8)
  }
  for(const r of rows)if(r.hold)r.goal=[.5,-.4]
  const changed=solveField(rows)
  assert.deepEqual(changed.samples,fit.samples)
  assert.equal(lipVerdict(changed.report.forecast).pass,false)
})

test('unseen, opposing and nonresponsive regions do not receive a correction',()=>{
  const rows=fixture({sides:true,reverse:true})
  assert.equal(solveField(rows).samples.length,0)
  for(const r of rows)r.response=null
  const rejected=solveField(rows)
  assert.equal(rejected.samples.length,0)
  assert.equal(lipVerdict(rejected.report.forecast).pass,false)
  const single=fixture()
  for(const r of single)if(r.x<0)r.response=null
  const result=solveField(single)
  assert.ok(result.samples.length>0)
  assert.ok(result.samples.every(s=>single[s.triangle].x>=0))
  assert.equal(lipVerdict(result.report.forecast).pass,false)
})

test('a sparse profile is disclosed and may veto a confident frontal win',()=>{
  const scores=solveField(fixture({sides:true})).report.forecast
  const held=scores.upper.left.held
  held.count=3;held.blocks=1;held.changed=0;held.after=held.before;held.meanGain=0
  assert.deepEqual(lipVerdict(scores),{pass:true,limited:['upper/left']})
  held.meanGain=-.01
  assert.equal(lipVerdict(scores).pass,false)
})

test('probe reads camera responses separately and rejects a stuck or irreversible shader',()=>{
  const render=(s,size,{chromaProbe:[r,b]=[0,0]}={})=>
    [Uint8Array.of(140+100*r,120,115+100*b,255),Uint8Array.of(120,120,120,255)]
  const probe=measureChromaProbes(render,{},{}),row={k:0,j:0}
  assert.ok(responseAt(row,probe)?.det>.5)
  assert.equal(responseAt({...row,k:1},probe),null)
  assert.throws(()=>measureChromaProbes(render,{}, {},0),/bounded/)
  let stuck=false
  assert.throws(()=>measureChromaProbes((s,size,options)=>{
    if(options)stuck=true
    return render(s,size,stuck?{chromaProbe:[.12,.12]}:{})
  },{},{}),/restore/)
})

test('no lip proposal is available when lighting or original topology consent is missing',async()=>{
  const gates={geometry:true,alignment:true,lighting:true,shader:true,sss:true,materials:true,shadow:true}
  for(const key of Object.keys(gates))
    await assert.rejects(solveLipChroma({lab:{report:{ready:true,gates:{...gates,[key]:false}}}}),/approved/)
  await assert.rejects(solveLipChroma({lab:{report:{ready:true,gates}}}),/normal map/)
})
