import test from 'node:test'
import assert from 'node:assert/strict'
import {Quaternion,Vector3} from 'three'
import {featherRegions,fitHandleBounds,fitContourArcs,installRegionSupport} from '../../scripts/character-runtime/region-support.mjs'
import {contourSamples} from '../../src/character/contour-samples.js'
import {landmarkPosition,landmarkSupports} from '../../src/head/landmark-support.js'
import {createSculpt} from '../../src/head/sculpt.js'
import {sculptPatches,sculptOrigin} from '../../src/character/sculpt-blend.js'
import {readArray} from '../../src/character/arrays.js'
import {bindStudent} from '../../src/character/student.js'
import {bindFaceModel,projectRegions} from '../../src/conform/face-projection.js'
import {decodeFace,encodeFace} from '../../src/state/face.js'

// Five skin samples in a mirrored strip between a joint and a detached part.
const mean=Float32Array.of(3,2,1, -4,0,0, -1,1,0, 0,2,0, 1,1,0, 4,0,0, 8,2,4)
function fixture(){
  const calibration=[],layers=[]
  let pos=0,offset=0
  function add(a,type='u4'){
    const ref=[type,pos,a.length],pad=(8-a.byteLength%8)%8
    calibration.push(Buffer.from(a.buffer),Buffer.alloc(pad))
    pos+=a.byteLength+pad
    return ref
  }
  const anchor=add(mean.slice(),'f4')
  const patches=['tip_L','mid','tip_R'].map(id=>({id,modes:1}))
  const sculptBlend={version:1,leads:add(Uint32Array.of(2,1,1,2,4,4,2)),
    others:add(Uint32Array.of(0,0,2,5,2,0,0)),shares:add(Float32Array.of(.25,.125,.125,.25),'f4')}
  const tail=()=>add(Uint32Array.of(33,44))
  const student=[3,5,3].map((n,i)=>{
    const info={group:'face'+i,rows:n*3,offset,rank:1,cols:1,wide:false,float:i===1}
    const Data=info.float?Float32Array:Int16Array
    const decoder=Data.from({length:3*n},(_,k)=>10*i+k+1),pad=decoder.byteLength%4
    layers.push(Buffer.from(Float32Array.of(.5).buffer),Buffer.from(decoder.buffer),Buffer.alloc(pad))
    offset+=4+decoder.byteLength+pad
    return info
  })
  const face={petiteFrame:[],patches,sculptBlend,student,layerBytes:offset,parameters:{test:['u4',offset,2]}}
  const spec={anchor,face,pose:{starts:tail(),inputs:tail()},skinning:{starts:tail(),inputs:tail()},
    definition:tail(),athletic:{raw:tail(),v:tail(),j:tail()}}
  layers.push(Buffer.from(Uint32Array.of(4,5).buffer))
  return new Map([['model.json',Buffer.from(JSON.stringify(spec))],
    ['calibration.bin',Buffer.concat(calibration)],['face.student',Buffer.concat(layers)]])
}

function load(assets){
  const spec=JSON.parse(assets.get('model.json')),{face}=spec
  const calibration=assets.get('calibration.bin')
  const read=d=>readArray(calibration,d),net=assets.get('face.student')
  const head={mean:read(spec.anchor),jointNames:['joint'],mirror:Uint16Array.of(4,3,2,1,0),
    reliefRow:Uint32Array.of(0,1,3,5,7,8),reliefIndex:Uint16Array.of(1,0,2,1,3,2,4,3),
    patches:sculptPatches(face,read,7)}
  for(const [index,p] of head.patches.entries()){
    p.origin=sculptOrigin(p,head.mean)
    p.index=index
    p.ids=p.ids.map(v=>v/3)
    head[p.id+'Ids']=p.ids
  }
  bindStudent('face',head,net.subarray(0,face.layerBytes),face.student,readArray)
  return {assets,spec,read,head,net}
}

test('a mirrored, active one-ring falloff keeps the editable samples and fitted pivots',()=>{
  const assets=fixture(),prior=load(assets)
  const before=bindFaceModel(prior.head,prior.head)
  const result=installRegionSupport(prior)
  assert.equal(result.regions,3)
  assert.equal(result.added,4)
  assert.ok(result.peak>0&&result.peak<3e-7)
  const {head,spec,read,net}=load(assets)
  const after=bindFaceModel(head,head)
  const sums=new Float64Array(7)
  for(const [i,p] of head.patches.entries()){
    const old=prior.head.patches[i]
    assert.ok(p.ids.length>old.ids.length)
    assert.deepEqual(p.origin,old.origin)
    assert.deepEqual(after.patches[i].origin,before.patches[i].origin)
    for(const [j,v] of p.ids.entries()){
      sums[v]+=p.weights[j]
      const k=p.border[j]?p.border[j]-1:j,h=old.ids.indexOf(p.ids[k])
      assert.ok(h>=0)
      assert.deepEqual(p.pca.slice(3*j,3*j+3),old.pca.slice(3*h,3*h+3))
    }
  }
  for(const sum of sums)assert.ok(Math.abs(sum-1)<1e-7)
  assert.deepEqual(Array.from(head.patches[0].ids),[1,2,3,4])
  assert.deepEqual(Array.from(head.patches[2].ids),[2,3,4,5])
  const states=head.patches.map((_,i)=>({weights:[0],quaternion:new Quaternion(),scale:1,
    translation:[i===0?10:0,0,0],details:[]}))
  const delta=projectRegions(after,states,1)
  assert.equal(projectRegions(before,states,1)[12],0)
  assert.ok(delta[12]>0&&delta[12]<3e-7)
  assert.equal(delta[15],0)
  assert.equal(delta[0],0)
  assert.equal(delta[18],0)
  assert.equal(head.patches[2].weights[0],delta[12])
  for(const key of ['pose','skinning','athletic'])for(const k of Object.keys(spec[key]))
    assert.deepEqual(read(spec[key][k]),prior.read(prior.spec[key][k]))
  assert.deepEqual(read(spec.definition),prior.read(prior.spec.definition))
  assert.deepEqual(readArray(net,spec.face.parameters.test),Uint32Array.of(4,5))
  assert.throws(()=>installRegionSupport(load(assets)),/fitted Petite/)
})

test('legacy offsets align to the extended surface and re-encode in their fixed archive slots',()=>{
  const assets=fixture(),old=load(assets)
  installRegionSupport(old)
  const {head}=load(assets)
  const projection=bindFaceModel(head,head)
  head.regions={geometry:(s,f)=>projectRegions(projection,s,f),origins:Float32Array.from(projection.patches.flatMap(p=>[...p.origin]))}
  const file={factor:1,markers:[],patches:old.head.patches.map((p,i)=>({
    center:head.regions.origins.slice(3*i,3*i+3),quaternion:[0,0,0,1],weights:[0],scale:1,
    offsets:Float32Array.from({length:3*p.ids.length},(_,k)=>(i+k+1)/64)
  }))}
  const decoded=decodeFace(head,'dna:'+'a'.repeat(64),file)
  const states=decoded.patches.map(p=>({...p,quaternion:new Quaternion(),details:[{patch:p,amount:1}]}))
  for(const [i,p] of head.patches.entries()){
    const offsets=decoded.patches[i].offsets
    assert.equal(offsets.length,p.ids.length*3)
    for(const [j,donor] of p.border.entries())if(donor)
      assert.deepEqual(offsets.slice(3*j,3*j+3),offsets.slice(3*donor-3,3*donor))
  }
  const delta=head.regions.geometry(states,1)
  const saved=encodeFace(head,states,delta,[],{})
  for(const [i,p] of saved.patches.entries())assert.deepEqual(p.offsets,file.patches[i].offsets)
  file.patches[0].offsets=new Float32Array()
  const empty=decodeFace(head,'dna:'+'b'.repeat(64),file)
  assert.deepEqual(empty.patches[0].offsets,new Float32Array(3*head.patches[0].ids.length))
  file.patches[0].offsets=new Float32Array(1)
  assert.throws(()=>decodeFace(head,'dna:'+'c'.repeat(64),file),/Incompatible sculpt offsets/)
})

test('invalid borders, detached vertices and stale weights fail before the profile changes',()=>{
  const a=fixture(),m=load(a),original=a.get('model.json')
  m.head.reliefIndex[0]=99
  assert.throws(()=>featherRegions(m.head),/Invalid sculpt surface/)
  assert.strictEqual(a.get('model.json'),original)
  const stale=load(a)
  stale.head.patches[0].weights[0]=.4
  assert.throws(()=>installRegionSupport(stale),/Stale sculpt profile/)
  assert.strictEqual(a.get('model.json'),original)
  installRegionSupport(load(a))
  const {spec,read}=load(a)
  const pairs=read(spec.face.patches[0].border)
  pairs[1]=pairs[0]
  assert.throws(()=>load(a),/Invalid sculpt border donor/)
})

test('uniform central joint support can borrow a bilateral pair without breaking its tie',()=>{
  const surfaces={
    mean:[0,1,0,-1,0,0,0,0,0,1,0,0],jointNames:['pivot'],mirror:[2,1,0],
    reliefRow:[0,1,3,4],reliefIndex:[1,0,2,1],
    patches:[
      {id:'north',ids:[0,1,3],weights:[.5,.25,.25]},
      {id:'south',ids:[0,1,3],weights:[.5,.25,.25]},
      {id:'edge_L',ids:[1,2],weights:[.5,.5]},
      {id:'edge_R',ids:[2,3],weights:[.5,.5]}
    ]
  }
  const [a,b,l,r]=featherRegions(surfaces)
  assert(!a.has(0)&&!b.has(0))
  assert.equal(l.get(0).donor,1)
  assert.equal(r.get(0).donor,3)
  assert.equal(l.get(0).weight,r.get(0).weight)
  const remaining=Math.fround(.5-l.get(0).weight)
  assert.ok(remaining<.5&&remaining>.499999)
  assert.equal(2*remaining+l.get(0).weight+r.get(0).weight,1)
})

test('the live handle sample and solver share one-ring support while bounds retain their centres',()=>{
  const {head}=load(fixture())
  const limits={min:[-2,-3,-4],max:[3,4,5],minRotation:[-3,-2,-1],maxRotation:[4,5,6],minScale:.8,maxScale:1.2}
  const handles=['tip_L','tip_R'].map((id,i)=>({id,mirror:i?'tip_L':'tip_R',limits:structuredClone(limits)}))
  assert.equal(fitHandleBounds(head,handles),2)
  assert.deepEqual(handles[0].limits,handles[1].limits)
  const a=handles[0].limits
  for(const [low,high] of [['min','max'],['minRotation','maxRotation'],['minScale','maxScale']]){
    for(const [i,v] of [a[low]].flat().entries()){
      const l=[limits[low]].flat()[i],h=[limits[high]].flat()[i],u=[a[high]].flat()[i]
      assert.ok(l>v&&u>h&&l-v<=1e-5)
      assert.ok(Math.abs(l+h-v-u)<1e-12)
    }
  }
  const native=mean.slice(3,-3),samples=landmarkSupports({...head,markers:{left:0,right:4},native})
  const anchor=v=>landmarkPosition(new Vector3(),native,{vertex:v,support:samples.get(v)})
  assert.equal(anchor(0).x,-anchor(4).x)
  assert.ok(anchor(0).y>0&&anchor(0).y<.0001)
  assert.equal(anchor(2).y,2)
  const patch={index:0,modes:1,row:[0,1],weights:[1,1],quant:[1],
    student:{rows:6,rank:1,cols:1,encoder:[1],decoder:[1,0,0,3,0,0]}}
  const solve=markerSamples=>{
    const run=createSculpt({patches:[patch],best:[1,1],markerSamples},(_,__,___,d)=>d)
    const state=[{weights:[0]}]
    run(state,[{id:'left',vertex:0}],new Map([[0,[1,0,0]]]),{stabilize:false})
    return state[0].weights[0]
  }
  const change=solve()-solve(samples)
  assert.ok(change>0&&change<.0001)
})

test('fitted contour fractions preserve scan IDs and follow the live surface without moving corners',()=>{
  const {head}=load(fixture())
  const path={indices:[0,1,2,3]}
  assert.equal(fitContourArcs(head,[path]),1)
  assert.deepEqual(path.indices,[0,1,2,3])
  assert.equal(path.arc[0],0)
  assert.equal(path.arc[3],0)
  assert.ok(path.arc[1]<0)
  const positioned=mean.slice(3)
  const curve=contourSamples(path,positioned)
  assert.equal(curve[0].x,-4)
  assert.equal(curve[3].x,1)
  assert.ok(curve[1].x<-1&&curve[1].x>-1.0001)
  positioned[0]=-6
  assert.ok(contourSamples(path,positioned)[1].x<curve[1].x)
  path.arc[1]=NaN
  assert.throws(()=>contourSamples(path,positioned),/fraction/)
  assert.throws(()=>fitContourArcs(head,[{indices:[1,2,2]}]),/Empty facial contour/)
})
