import assert from 'node:assert/strict'
import test from 'node:test'
import {Color,Ray,Vector3} from 'three'
import {HEAD,TEETH,EYE} from '../../src/head/archive.js'
import {createPicker} from '../../src/head/picking.js'
import {applyGroomDye,createGroomSampler,groomStrokes,normalizeFaceGroom,validateFaceGroom} from '../../src/portrait/face-groom.js'

const start=[.02,1.55,.11],end=[.032,1.55,.11]
const brush={region:'beard',strength:100,radius:4}
const draw=(tool,options={},path=[start,end])=>groomStrokes([path],{...brush,tool,...options})
const sample=(faceGroom,region='beard')=>createGroomSampler({faceGroom},region)
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-7,`${a} ≠ ${b}`)

test('a skin pick transfers through a deformed triangle at sub-vertex precision',async()=>{
  const anchor=new Float32Array(3*HEAD)
  anchor.set([0,0,0,.02,0,0,.02,.02,0,0,.02,0])
  // A non-degenerate orientation for the existing detached-part follower.
  for(let i=4;i<HEAD;i++)anchor.set([Math.sin(i),Math.cos(i),.1],3*i)
  const picker=await createPicker(anchor,[0,1,2,0,2,3],{native:anchor,teethFaces:[],eyeLeftFaces:[],eyeRightFaces:[]})
  const head={anchor,teeth:new Float32Array(3*TEETH),eyeLeft:new Float32Array(3*EYE),eyeRight:new Float32Array(3*EYE)}
  const origin=new Vector3(.1,.3,-.2)
  const ray=(x,y)=>new Ray(new Vector3(x,y,.3).add(origin),new Vector3(0,0,-1))
  const neutral={positions:anchor,head}
  const snapped=picker.query(neutral,ray(.012,.007),origin)
  assert.ok(!Object.hasOwn(snapped,'template'))
  const first=picker.query(neutral,ray(.012,.007),origin,true)
  assert.equal(first.id,snapped.id)
  assert.ok(first.point.equals(snapped.point))
  near(first.template[0],.012)
  near(first.template[1],.007)
  const positions=anchor.slice()
  for(let i=0;i<4;i++){
    positions[i*3]=.03-anchor[i*3+1]
    positions[i*3+1]=2*anchor[i*3]
    positions[i*3+2]=anchor[i*3]
  }
  const moved=picker.query({positions,head},ray(.023,.024),origin,true)
  first.template.forEach((v,i)=>near(v,moved.template[i]))
  const groom=sample(draw('erase',{radius:.2},[first.template]))
  assert.equal(groom(moved.template).density,0)
  assert.equal(groom([.013,.007,0]).density,1)
})

test('coverage follows the full 3D path and is independent of point frequency and other layers',()=>{
  const line=draw('erase'),paint=sample(line)
  assert.equal(paint([.026,1.55,.11]).density,0)
  assert.equal(paint([.026,1.55,.12]).density,1)
  const border=paint([.026,1.552,.11]).density
  assert.ok(border>0&&border<1)
  for(const region of ['fuzz','brows','mustache'])assert.equal(sample(line,region)(start).density,1)
  const once=sample(draw('erase',{strength:50},[start,end,start,end]))
  assert.equal(once([.025,1.55,.11]).density,.5)
  const dot=sample(draw('erase',{},[start]))
  assert.equal(dot(new Vector3(...start)).density,0)
  assert.equal(dot(end).density,1)
})

test('local paint overrides photo gaps and keeps independent length, thickness, lift and whitening',()=>{
  const edits=[...draw('density',{density:165}),...draw('length',{length:0}),...draw('diameter',{diameter:170}),
    ...draw('gray',{gray:-40}),...draw('elevation',{elevation:30})]
  const photo={density:0,direction:[0,1,0],weight:.8}
  const v=sample(edits)(start,0,photo)
  near(v.density,1.65);near(v.diameter,1.7);near(v.elevation,Math.PI/6)
  assert.equal(v.length,0)
  assert.equal(v.gray,-.4)
  assert.equal(v.weight,.8)
  assert.deepEqual(v.direction,photo.direction)
  assert.equal(photo.density,0)
})

test('comb and mirror reverse correctly with opposing reference guides',()=>{
  const comb=draw('comb',{mirror:true,reverse:true,region:'brows'})
  const paint=sample(comb,'brows')
  const right=paint(start,1,{density:.9,direction:[1,0,0],weight:1})
  assert.deepEqual(right.direction,[-1,0,0])
  assert.equal(right.weight,1)
  assert.equal(right.density,.9)
  assert.deepEqual(paint([-.022,1.55,.11]).direction,[1,0,0])
  const conflict=sample([...draw('comb'),...draw('comb',{reverse:true,strength:50})])(start)
  assert.deepEqual(conflict.direction,[-1,0,0])
  assert.equal(sample(draw('comb',{},[start,start]))(start).direction,null)
  assert.deepEqual(draw('comb',{},[start]),[])
})

test('part creates a bare line with opposing lay and preserves distant roots',()=>{
  const paint=sample(draw('part'))
  assert.equal(paint(start).density,0)
  assert.equal(paint([.024,1.551,.11]).direction[1],1)
  assert.equal(paint([.024,1.549,.11]).direction[1],-1)
  assert.equal(paint([.024,1.556,.11]).direction,null)
})

test('one guide selects a stable nearest follicle across save, reordered candidates and subsequent trims',()=>{
  const strokes=[...draw('guide'),...draw('length',{length:50})]
  const restored=normalizeFaceGroom(JSON.parse(JSON.stringify(strokes)))
  assert.deepEqual(restored,strokes)
  assert.notEqual(strokes[0].points[0],restored[0].points[0])
  for(const ids of [[0,1,2],[2,1,0]]){
    const paint=sample(restored)
    assert.equal(paint.guides,true)
    const positions=[start,start,end]
    for(const id of ids)paint.candidate(positions[id],id)
    const values=positions.map((p,id)=>paint(p,id))
    assert.equal(values[0].guide,true)
    near(values[0].guideLengthMm,6)
    assert.deepEqual(values[0].direction,[1,0,0])
    assert.equal(values[1].guide,false)
    assert.equal(values[2].guide,false)
    assert.equal(values[1].length,.5)
  }
  const missing=sample(draw('guide'))
  missing.candidate(end,1)
  assert.equal(missing(end,1).guide,false)
})

test('stroke storage is bounded and rejects malformed imports',()=>{
  const stroke=draw('erase')[0]
  for(const bad of [null,{},[{...stroke,tool:'constructor'}],[{...stroke,region:'none'}],[{...stroke,radius:0}],
    [{...stroke,points:[[1,2,NaN]]}],[{...stroke,points:[start,[0,0,0]]}],[{...stroke,strength:3}],
    [{...stroke,value:2.1}],[{...stroke,points:Array(257).fill(start)}],Array(257).fill(stroke),
    Array(33).fill({...stroke,points:Array(256).fill(start)})]){
    assert.throws(()=>validateFaceGroom(bad))
    assert.deepEqual(normalizeFaceGroom(bad),[])
  }
})

test('curved guide tangents follow arc length, resolve tight turns and accept later comb edits',()=>{
  const path=[start,[.021,1.55,.11],[.026,1.55,.11],[.026,1.556,.11]]
  const select=edits=>{
    const paint=sample(edits)
    paint.candidate(start,0)
    return paint(start,0)
  }
  const guide=draw('guide',{},path)
  const curved=select(guide)
  near(curved.guideLengthMm,12)
  near(curved.guideDirection(.25)[0],1)
  near(curved.guideDirection(.5)[0],Math.SQRT1_2)
  near(curved.guideDirection(.75)[1],1)
  const edited=select([...guide,...draw('comb',{reverse:true})])
  near(edited.guideDirection(.9)[0],-1)
  const cusp=select(draw('guide',{},[start,end,start]))
  near(Math.hypot(...cusp.guideDirection(.5)),1)
})

test('a long tablet gesture preserves both endpoints within the storage limit',()=>{
  const path=Array.from({length:900},(_,i)=>[i*.0001,1.55,.11])
  const strokes=draw('comb',{reverse:true},path)
  validateFaceGroom(strokes)
  assert.deepEqual(strokes[0].points[0],path.at(-1))
  assert.deepEqual(strokes[0].points.at(-1),path[0])
  assert.equal(sample(strokes)([.07,1.55,.11]).direction[0],-1)
})

test('softness defines the full-strength core, smooth transition and strict outer radius',()=>{
  const at=(paint,mm)=>paint([.024,1.55+mm*.001,.11]).density
  const hard=sample(draw('erase',{softness:0}))
  assert.equal(at(hard,3.999),0)
  assert.equal(at(hard,4.001),1)
  const half=sample(draw('erase',{softness:50}))
  assert.equal(at(half,1.999),0)
  near(at(half,3),.5)
  assert.equal(at(half,4.001),1)
  const soft=sample(draw('erase',{softness:100,strength:60}))
  near(at(soft,0),.4)
  near(at(soft,2),.7)
  let last=.4
  for(let i=0;i<500;i++){
    const value=at(soft,i/100)
    assert.ok(value>=last&&value<=1)
    last=value
  }
  const legacy=draw('erase')
  assert.equal('softness' in normalizeFaceGroom(legacy)[0],false)
  near(at(sample(legacy),2.7),.5)
  for(const bad of [-1,101,NaN])assert.throws(()=>validateFaceGroom(draw('erase',{softness:bad})))
})

test('mirrored Restore returns local density to the photo field while preserving the other channels',()=>{
  const base={density:.368,direction:[0,-1,0],weight:1}
  const edits=[...draw('length',{mirror:true,length:27}),...draw('erase',{mirror:true,softness:55})]
  const patch=draw('restore',{mirror:true,softness:40,radius:1},[start])
  const all=[...edits,...patch]
  assert.deepEqual(normalizeFaceGroom(JSON.parse(JSON.stringify(all))),all)
  const restored=sample(all)
  for(const sign of [-1,1]){
    const result=restored([sign*start[0],start[1],start[2]],1,base)
    assert.equal(result.density,base.density)
    assert.equal(result.length,.27)
    assert.deepEqual(result.direction,base.direction)
    assert.equal(restored([sign*end[0],end[1],end[2]],1,base).density,0)
  }
  assert.equal(restored(start,1,{density:0}).density,0)
  assert.equal(sample(all,'mustache')(start,1,base).density,base.density)
})

test('a clump gathers from both sides of a lock and mirrors direction in the neutral surface',()=>{
  const strokes=draw('clump',{clump:80,mirror:true})
  const read=sample(strokes)
  for(const side of [-1,1]){
    const hit=read([side*.024,1.551,.11])
    near(hit.clump,.8)
    near(hit.clumpDirection[0],side)
    near(hit.clumpOffset[1],-.001)
    near(hit.clumpOffset[0],0)
  }
  assert.equal(read([.024,1.555,.11]).clump,0)
  const dab=sample(draw('clump',{clump:100},[start]))([.021,1.55,.11])
  assert.equal(dab.clumpDirection,null)
  near(dab.clumpOffset[0],-.001)
  const clear=sample([...strokes,...draw('clump',{clump:0})])
  assert.equal(clear(start).clump,0)
  assert.throws(()=>validateFaceGroom(draw('clump',{clump:101})))
})

test('local dye layers blend once per stroke in linear light, from root to tip',()=>{
  const base=draw('dye',{dyeColor:'#ff0000',tipColor:'#0000ff',mirror:true})
  const glaze=draw('dye',{dyeColor:'#00ff00',strength:50},[start,end,start,end])
  const strokes=normalizeFaceGroom(JSON.parse(JSON.stringify([...base,...glaze])))
  assert.deepEqual(strokes,[...base,...glaze])
  const read=sample(strokes)
  const color=(pos,t)=>applyGroomDye(new Color(1,1,1),read(pos).dye,t).toArray()
  assert.deepEqual(color(start,0),[.5,.5,0])
  assert.deepEqual(color(start,.5),[.25,.5,.25])
  assert.deepEqual(color(start,1),[0,.5,.5])
  assert.deepEqual(color([-.02,1.55,.11],1),[0,0,1])
  assert.deepEqual(color([0,1.55,.11],0),[1,1,1])
  assert.equal(sample(strokes,'brows')(start).dye,undefined)
  const edge=sample(draw('dye',{dyeColor:'#808080',softness:100}))([.02,1.552,.11])
  near(edge.dye[6],.5)
  near(edge.dye[0],new Color('#808080').r*.5)
  for(const bad of ['red','#fff','none','#12345z',5,null]){
    assert.throws(()=>validateFaceGroom(draw('dye',{dyeColor:bad})))
    assert.throws(()=>validateFaceGroom([{...base[0],tipColor:bad}]))
  }
})
