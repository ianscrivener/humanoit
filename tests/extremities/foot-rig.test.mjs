import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {readEpic} from '../../src/epic/archive.js'
import {attachSoles} from '../../src/epic/soles.js'
import {createShape} from '../../src/epic/shape.js'
import {createPoser,loadPoseSkin,createBindCleanup} from '../../src/posing/index.js'
import {createFootCapture} from '../../src/extremities/capture.js'
import {createExtremities} from '../../src/extremities/index.js'
import {digitAngles} from '../../src/extremities/angles.js'
import {toes} from '../../src/extremities/controls.js'

const bytes=file=>readFileSync(resolveAsset('public/'+file))
const body=await readEpic({bytes:bytes('epic/form-v1.bin')})
attachSoles(body)
body.poseSkin=await loadPoseSkin({bytes:bytes('posing/skin-v1.bin')})
const rest=createBindCleanup(body)(createShape(body).fit({}))
const capture=createFootCapture(body,{rest})
const minimum=p=>{
  let min=Infinity
  for(let k=1;k<p.length;k+=3)min=Math.min(min,p[k])
  return min
}
const distance=(a,b,k)=>Math.hypot(a[k]-b[k],a[k+1]-b[k+1],a[k+2]-b[k+2])

test('each virtual DIP curls the correct distal surface without moving the opposite foot or editing rest',()=>{
  const snapshot=rest.positions.slice()
  for(const id of toes.slice(1))for(const side of ['left','right']){
    const l=side==='left',name=id+'_02_'+(l?'l':'r')
    const p=capture.pose({[side]:{[id+'Dip']:24}})
    const bone=body.jointNames.indexOf(name)
    let moved=0,other=0
    for(let i=0,k=0;k<p.length;i++,k+=3){
      if(body.jointIds[body.offsets[i]]===bone)moved=Math.max(moved,snapshot[k+1]-p[k+1])
      if((l?1:-1)*snapshot[k]<=0)other=Math.max(other,distance(p,snapshot,k))
    }
    assert.ok(moved>.002&&moved<.013,name+' '+moved)
    assert.equal(other,0)
    assert.deepEqual(capture.frame.joints,rest.joints)
    assert.deepEqual(capture.frame.rotations,rest.rotations)
  }
  assert.deepEqual(snapshot,rest.positions)
  assert.deepEqual(snapshot,capture.pose())
})

test('capture shares the editor pose and folds, with no floor reset before world placement',()=>{
  const digits={left:{toeCurl:75,indextoeDip:18,archFlex:7,plantarFolds:80,metatarsalFan:2},right:{toeLift:20}}
  const expected=capture.pose(digits).slice()
  assert.ok(minimum(expected)<-.005)
  const e=createExtremities(body),pose=createPoser(body)
  const frame=pose(rest,'a',{angles:e.angles(digits),clearance:false,ground:false})
  e.finish(frame,digits,{rest,ground:false})
  assert.deepEqual(frame.positions,expected)
  capture.pose({toeLift:84})
  assert.deepEqual(capture.pose(digits),expected)
  e.finish(pose(rest,'a',{angles:e.angles(digits)}),digits,{rest})
  assert.ok(Math.abs(minimum(frame.positions))<1e-6)
})

test('arch, fan and large fold controls have distinct effects, and creases require a bend',()=>{
  const baseline=capture.pose({toeCurl:60}).slice()
  for(const [key,v] of Object.entries({archFlex:8,metatarsalFan:4,plantarFolds:100})){
    const p=capture.pose({toeCurl:60,[key]:v})
    let moved=0
    for(let i=0;i<p.length;i+=3)moved=Math.max(moved,distance(p,baseline,i))
    assert.ok(moved>.00015&&moved<.012,key+' '+moved)
  }
})

test('contact clamps loaded skin to the requested world floor, compresses and widens pads, ignores lifted feet',()=>{
  const p=capture.pose(),floor=.02
  const min=minimum(p)
  for(let i=1;i<p.length;i+=3)p[i]+=floor-min+(p[i-1]<0?.035:-.0006)
  const before=p.slice()
  assert.equal(capture.contact(p,{floor}),p)
  assert.ok(minimum(p)>=floor-1e-7)
  let pressure=0,compress=0,expand=0,other=0
  for(let i=0;i<p.length;i+=3){
    if(before[i]<0)other=Math.max(other,distance(p,before,i))
    pressure=Math.max(pressure,capture.pressure[i/3])
    compress=Math.max(compress,before[i+1]-p[i+1])
    expand=Math.max(expand,Math.abs(p[i]-before[i]))
  }
  assert.equal(other,0)
  assert.equal(pressure,1)
  assert.ok(compress>.0002&&compress<.005)
  assert.ok(expand>.0001&&expand<.002)
  const stable=p.slice()
  capture.contact(p,{load:0})
  assert.deepEqual(p,stable)
  assert.ok(!capture.pressure.some(Boolean))
})

test('opposing keyed spreads and stacked curls share a finite joint budget',()=>{
  const a=digitAngles({left:{toeCurl:100,indextoeMtp:-19,indextoeIp:42,bigtoeSpread:9,indextoeSpread:-7,bigtoeIp:42}})
  assert.equal(a.indextoe_01_l[2],-23)
  assert.equal(a.indextoe_02_l[2],-43)
  assert.equal(a.bigtoe_02_l[2],-60)
  assert.ok(a.indextoe_01_l[1]>a.bigtoe_01_l[1])
})
