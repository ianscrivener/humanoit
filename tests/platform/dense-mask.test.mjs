import test from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from '../fixtures/dense-head.mjs'
import {HEAD} from '../../src/head/archive.js'
import {lipRims} from '../../src/head/lip-shape.js'
import {lipSeam} from '../../src/lips/seam.js'
import {headParts} from '../../src/precision/solve/head-parts.js'
import {denseBrushVertex,denseMask,denseMaskView,validateDenseMask} from '../../src/precision/solve/dense-mask.js'

// All coordinates below refer to a synthetic ellipsoid, or two overlapping
// triangles. The shape, views and mask need no installed model or renderer.
const {data,rig}=fixture(),positions=data.anchor,options={data,rig,positions}
const size=271
const front=denseMaskView({...options,size})
const at=(x,y)=>front.vertex[y*size+x]
const a=at(158,159),b=at(170,159),c=at(180,159),opposite=at(90,159)
const paint=(strokes,extra={})=>denseMask({...options,start:'empty',strokes,...extra})

test('the anatomical mask cannot be reopened with paint or an all-ones array',()=>{
  const weights=new Float32Array(HEAD).fill(1),before=positions.slice()
  const mask=denseMask({...options,weights,pins:[b],strokes:[{vertices:[a,b,c],radiusMm:100}]})
  const {kind,seam,outer,regions,hidden}=headParts(data,rig)
  assert.ok(mask instanceof Float32Array&&mask.length===HEAD)
  assert.equal(mask[b],0)
  assert.equal(mask[a],1)
  assert.ok(mask.some(w=>w>0&&w<1))
  for(let i=0;i<HEAD;i++)if(kind[i]||seam.has(i))assert.equal(mask[i],0)
  for(let f=0;f<regions.length;f++)if(hidden[f]&&!regions[f].startsWith('Lip')||/ear|Neck|Crown|Back/.test(regions[f]))
    for(let j=0;j<3;j++)assert.equal(mask[outer[3*f+j]],0)
  for(let i=0;i<HEAD;i++)if(!rig.canDetail(i))assert.equal(mask[i],0)
  assert.ok(mask.every(w=>w>=0&&w<=1))
  assert.ok(weights.every(w=>w===1))
  assert.deepEqual(positions,before)
})

test('soft strokes respect order, physical edge lengths, pins and asymmetric inputs',()=>{
  const {links}=headParts(data,rig),[near]=links[b]
  const path=[{vertex:b,strength:.8,radiusMm:10},{vertex:b,strength:-.25,radiusMm:10}]
  const stroke=paint(path)
  const d=Math.hypot(...[0,1,2].map(i=>positions[3*b+i]-positions[3*near+i]))*1000
  const t=d/10,w=1-t*t*(3-2*t)
  assert.ok(Math.abs(stroke[b]-.6)<1e-6)
  assert.ok(Math.abs(stroke[near]-.8*w*(1-.25*w))<1e-6)
  assert.equal(stroke[opposite],0)
  assert.ok(paint(path,{pins:[b]}).every(v=>v===0))
  const weights=new Float32Array(HEAD)
  weights[b]=.25
  const custom=paint([{vertices:[a,c],radiusMm:.1}],{weights})
  assert.equal(custom[b],.25)
  assert.equal(custom[a],1)
  assert.equal(custom[c],1)
  assert.equal(custom[opposite],0)
  assert.deepEqual(paint(path),stroke)
})

test('folds that come close in a pose do not create brush shortcuts',()=>{
  const folded=positions.slice()
  folded.set(folded.subarray(3*b,3*b+3),3*opposite)
  const stroke=paint([{vertex:b}],{positions:folded})
  assert.equal(stroke[b],1)
  assert.equal(stroke[opposite],0)
})

test('pixel paths interpolate, preserve the opposite side and miss the background',()=>{
  const path={view:'front',size,points:[[158,159],[180,159]],radiusMm:5}
  const stroke=paint([path])
  for(const i of [a,b,c])assert.equal(stroke[i],1)
  assert.equal(stroke[opposite],0)
  assert.ok(paint([{...path,points:[[0,0]]}]).every(v=>!v))
  const overlay=denseMaskView({...options,size,mask:stroke})
  assert.equal(overlay.mmPerPixel,270/size)
  assert.deepEqual(overlay.vertex,front.vertex)
  const j=4*(159*size+170)
  assert.ok(overlay.rgba[j]<front.rgba[j]&&overlay.rgba[j+1]>overlay.rgba[j])
  for(const [view,sign,x] of [['left',1,35],['right',-1,235]]){
    const wide=paint([{view,size,points:[[x,145]],radiusMm:100}])
    assert.ok(wide.some(v=>v>.9))
    assert.ok(wide.every((v,i)=>!v||sign*positions[3*i]>=0))
  }
})

test('the first triangle occludes the one behind for both pixels and metre rays',()=>{
  const positions=Float32Array.from([10,40].flatMap(z=>[-10,1582,55+z,10,1582,55+z,0,1594,55+z]),v=>v/1000)
  const data={triangles:new Uint32Array([0,1,2,3,4,5])}
  const view=denseMaskView({data,positions,size:135})
  assert.equal(view.vertex[67*135+67],5)
  const pick=x=>denseBrushVertex({data,positions,origin:[x,1.592,1],direction:[0,0,-1]})
  assert.equal(pick(0),5)
  assert.equal(pick(.1),null)
  assert.equal(view.vertex[0],-1)
})

test('reject malformed weights, conflicting stroke sources and excessive input',()=>{
  const pixel={view:'right',points:[[3,5]],size:90}
  validateDenseMask({start:'empty',strokes:[pixel],strength:.75,maxDistanceMm:2})
  const weights=new Float32Array(HEAD)
  weights[1]=NaN
  for(const options of [{weights},{weights:[]},{start:'zero'},{featherMm:0},{lips:1.1},
    {strokes:Array(129).fill(pixel)},{strokes:[pixel,{...pixel,size:89}]},
    {strokes:Array(9).fill({vertices:Array(1024).fill(1)})}])assert.throws(()=>validateDenseMask(options))
  for(const stroke of [{},{vertex:HEAD},{vertex:1.1},{vertex:4,vertices:[3]},{vertex:3,view:'left'},
    {vertices:Array(1025).fill(1)},{...pixel,strength:-2},{...pixel,radiusMm:0},{...pixel,view:'back'},
    {...pixel,points:[[90,5]]},{...pixel,points:[]},{...pixel,size:2049},{...pixel,points:[[NaN,1]]}])
    assert.throws(()=>validateDenseMask({strokes:[stroke]}))
})

test('the under view paints the exposed underside through to the rig boundary',()=>{
  // The fixture normally gives the body the whole lower quarter. Extend the
  // synthetic rig down one side of the chin and lock the other.
  const extended={...rig,canDetail:i=>rig.canDetail(i)||positions[3*i]>0}
  const {regions,outer}=headParts(data,extended),view='under'
  const allowed={...options,rig:extended}
  const mask=denseMask(allowed),image=denseMaskView({...allowed,size,mask,view})
  const chin=new Set()
  regions.forEach((name,f)=>{
    if(name==='Under chin')for(let k=0;k<3;k++)chin.add(outer[3*f+k])
  })
  const selected=image.vertex.findIndex(i=>chin.has(i)&&mask[i]>.8)
  assert.ok(selected>=0)
  const pixel=[selected%size,Math.floor(selected/size)]
  const stroke=paint([{view,size,points:[pixel],radiusMm:20}],allowed)
  assert.ok(stroke[image.vertex[selected]]>.8)
  assert.ok([...chin].some(i=>!extended.canDetail(i)))
  for(const i of chin)if(!extended.canDetail(i))assert.equal(stroke[i],0)
})

// A 1 mm lattice with a synthetic bow, seal, lower shelf and one split
// vertex. Only the symbolic landmark IDs come from the existing topology.
function mouthPatch(){
  const ids=new Map(),mirror=new Map(),index=[]
  const key=(x,y)=>x+','+y,id=(x,y)=>ids.get(key(x,y))
  let free=HEAD-1
  function mark(i,x,y){
    assert.equal(id(x,y),undefined)
    ids.set(key(x,y),i)
    if(x){
      const j=free--
      ids.set(key(-x,y),j);mirror.set(i,j);mirror.set(j,i)
    }
  }
  mark(17088,0,20)
  lipRims.upper.forEach((i,k)=>mark(i,2*k,[7,8,9,10,9,8,7,6,5,4,3,2,1,0][k]))
  lipRims.lower.forEach((i,k)=>mark(i,2*k,[-12,-12,-12,-11,-11,-10,-9,-8,-7,-6,-5,-4,-3,-1][k]))
  lipSeam.forEach((row,j)=>row.slice(0,-1).forEach((i,k)=>mark(i,2*k,-2*j)))
  const anchor=new Float32Array(3*HEAD)
  for(let i=0;i<HEAD;i++)anchor[3*i]=1+i/HEAD
  for(let y=-21;y<=21;y++)for(let x=-36;x<=36;x++){
    if(id(x,y)===undefined)ids.set(key(x,y),free--)
    const i=id(x,y)
    anchor.set([x/1000,(1602-65+y)/1000,.12],3*i)
    if(x>-36&&y>-21){
      const a=id(x-1,y-1),b=id(x,y-1),c=id(x-1,y)
      index.push(a,b,i,a,i,c)
    }
  }
  const split=id(0,17),copy=free
  anchor.set(anchor.subarray(3*split,3*split+3),3*copy)
  index[index.indexOf(split)]=copy
  const model={...rig,mirrorVertex:i=>mirror.get(i)??i,canDetail:()=>true}
  return {data:{anchor,triangles:Uint32Array.from(index)},rig:model,positions:anchor,id,split,copy}
}

test('a traced lip follows each rim, fades around its corners and seals the oral side',()=>{
  const patch=mouthPatch(),{id,split,copy}=patch
  const mask=denseMask({...patch,lips:.3}),at=(x,y)=>mask[id(x,y)]
  const near=(actual,expected)=>assert.ok(Math.abs(actual-expected)<.001,actual+' ≠ '+expected)
  near(at(0,0),0)
  near(at(0,-1),0)
  near(at(0,-2),0)
  near(at(0,1),.15)
  near(at(0,-3),.15)
  near(at(0,3),.3)
  near(at(0,-6),.3)
  // The philtrum is outside the bow before the two peaks, and both rims
  // curve towards the corners instead of extending the middle lip height.
  near(at(6,9),.3)
  assert.ok(at(0,9)>.3&&at(0,9)<at(0,12))
  assert.ok(at(20,9)>at(0,9))
  assert.ok(at(20,-11)>at(0,-11))
  assert.ok(at(28,0)>.3&&at(28,0)<at(31,0))
  near(at(34,0),1)
  const stroke=paint([{vertex:split,radiusMm:.1}],patch)
  assert.equal(stroke[split],1)
  assert.equal(stroke[copy],1)
  assert.equal(denseMask({...patch,pins:[copy]})[split],0)
})

test('a uniform 1 mm vector field has a continuous geodesic taper at the lips',()=>{
  const patch=mouthPatch(),mask=denseMask(patch),{positions:p}=patch
  const {links}=headParts(patch.data,patch.rig)
  let peak=0,count=0
  for(let i=0;i<HEAD;i++)for(const j of links[i])if(i<j&&mask[i]!==mask[j]){
    const mm=1000*Math.hypot(...[0,1,2].map(k=>p[3*i+k]-p[3*j+k]))
    const delta=mask[i]-mask[j]
    peak=Math.max(peak,Math.hypot(.6*delta,.8*delta)/mm)
    count++
  }
  // Smoothstep's peak slope is 1.5 / width. The narrowest band is 2 mm.
  assert.ok(count>200)
  assert.ok(peak>0&&peak<=.75,peak+' mm per mm')
})
