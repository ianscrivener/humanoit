import assert from 'node:assert/strict'
import test from 'node:test'
import {Matrix3,Matrix4,Vector3} from 'three'
import {HEAD} from '../../src/head/archive.js'
import {densePose,denseWearer} from '../../src/precision/solve/dense-wearer.js'

const n=3*HEAD
const offset=[.002,.037,-.008]
const xyz=p=>new Vector3().fromArray(p)
function near(a,b){
  assert.ok(a.distanceTo(b)<.0000003,'unexpected displacement in mm: '+a.distanceTo(b)*1000)
}

// Synthetic welded body with a different base and projection from the
// fallback rig. Only the first vertex needs a nonzero displacement.
function fixture({display=true,coupled=true}={}){
  const data={anchor:new Float32Array(n+3)}
  data.anchor.set([.041,1.592,.104])
  const restPositions=data.anchor.slice()
  restPositions.set([.009,1.635,.093])
  restPositions.set([.049,1.25,.102],n)
  const head={preset:'neutral',expression:{blink:.75},rawExpression:{jawOpen:.5}}
  const s={engine:'epic',head,detail:{age:80},look:{faceFidelity:true}}
  const rig={apply({positions},h){
    const local=data.anchor.slice(0,n)
    local[0]+=(h.anatomy?.ageFolds??0)*.00001
    local[1]+=(h.expression?.blink??0)*.01
    local[2]+=(h.faceFidelity?.002:0)+(h.rawExpression?.jawOpen??0)*.006+(h.push??0)
    const out=positions.slice()
    for(let i=0;i<3;i++)out[i]+=local[i]-data.anchor[i]
    return {head:{anchor:local},positions:out,headProjection:new Matrix4().elements}
  }}
  const live=rig.apply({positions:restPositions},{...(display?head:{}),anatomy:{ageFolds:100},faceFidelity:true})
  const matrix=new Matrix4().makeRotationY(.65).scale(new Vector3(1.15,1.1,1.25))
  const linear=new Matrix3().setFromMatrix4(matrix)
  const world=new Vector3(-.008,1.62,.144)
  const points=restPositions.slice()
  world.clone().add(xyz(live.head.anchor).sub(xyz(data.anchor)).applyMatrix3(linear)).toArray(points)
  const ctx={s,model:{head:{...live.head,coupled},restPositions:points,rest:{headProjection:matrix.elements}}}
  return {ctx,head,data,rig,restPositions,offset,linear,world}
}

test('fixed wearer frame removes both expression channels while preserving age, fidelity, scale and asymmetry',()=>{
  const args=fixture(),{head,ctx,world,linear,restPositions}=args
  const original=structuredClone(ctx),wearer=structuredClone(denseWearer(ctx))
  assert.deepEqual(ctx,original)
  assert.equal(wearer.points.length,n)
  assert.equal(wearer.anchor.length,n)
  const pose=densePose({...args,wearer})
  assert.deepEqual(pose.projection,linear)
  const expected=v=>world.clone().add(v.applyMatrix3(linear)).sub(new Vector3(...offset))
  const baseline=pose(head),copy=baseline.slice()
  near(xyz(baseline),expected(new Vector3(.001,0,.002)))
  near(xyz(pose.posed(head)),expected(new Vector3(.001,.0075,.005)))
  near(xyz(pose({...head,push:.0015})),expected(new Vector3(.001,0,.0035)))
  near(xyz(pose.evaluate(head).anchor),xyz(original.model.head.anchor))
  near(xyz(baseline.subarray(n)),xyz(restPositions.subarray(n)).sub(new Vector3(...offset)))
  assert.deepEqual(baseline,copy)
  assert.deepEqual(ctx,original)
})

test('neutral offline snapshots work with a stored expression and stay isolated from later editor frames',()=>{
  const args=fixture({display:false}),{ctx,head}=args
  const wearer=denseWearer(ctx)
  const pose=densePose({...args,wearer}),first=pose(head)
  ctx.model.head.anchor.fill(1)
  ctx.model.restPositions.fill(2)
  ctx.model.rest.headProjection.fill(0)
  args.restPositions.fill(3)
  first[0]=9
  near(xyz(pose(head)),args.world.clone().add(new Vector3(.001,0,.002).applyMatrix3(args.linear)).sub(new Vector3(...offset)))
})

test('ordinary heads use the pre-face buffer without a displayed model and verify any unprojected snapshot',()=>{
  const args=fixture({coupled:false}),{ctx,rig,head,restPositions}=args
  const pose=densePose({...args,fidelity:true,age:80})
  near(xyz(pose(head)),xyz(restPositions).add(new Vector3(.001,0,.002)).sub(new Vector3(...offset)))
  const unprojected=denseWearer(ctx)
  delete unprojected.projection
  assert.throws(()=>densePose({...args,wearer:unprojected}),/does not match/)
  unprojected.points=rig.apply({positions:restPositions},{...head,anatomy:{ageFolds:100},faceFidelity:true}).positions.slice(0,n)
  assert.deepEqual(densePose({...args,wearer:unprojected})(head),pose(head))
})

test('stale, incomplete or nonprojectable wearers cannot silently fall back to a template',()=>{
  const args=fixture(),{ctx}=args,wearer=denseWearer(ctx)
  assert.throws(()=>densePose({...args,wearer,age:30}),/does not match/)
  assert.throws(()=>densePose({...args,wearer,fidelity:false}),/does not match/)
  assert.throws(()=>densePose({...args,wearer,offset:[0,NaN,0]}),/offset/)
  assert.throws(()=>densePose({...args,wearer,age:200}),/age/)
  const bad=structuredClone(wearer)
  bad.anchor[n-1]+=.0005
  assert.throws(()=>densePose({...args,wearer:bad}),/does not match/)
  ctx.model.head.inspectTeeth=true
  assert.throws(()=>denseWearer(ctx),/dental inspection/)
  ctx.model.head.inspectTeeth=false
  ctx.model.rest.headProjection.fill(0)
  assert.throws(()=>denseWearer(ctx),/body scale and orientation/)
  delete ctx.model.rest.headProjection
  assert.throws(()=>denseWearer(ctx),/Missing welded/)
  ctx.model.head.anchor=new Float32Array(n-3)
  assert.throws(()=>denseWearer(ctx),/surface/)
})
