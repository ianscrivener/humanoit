import test from 'node:test'
import assert from 'node:assert/strict'
import {mapSize as n} from '../../src/skin/face-map.js'
import {normalizeProject} from '../../src/app/storage.js'
import {project} from '../../src/app/models.js'
import {location} from '../../src/app/appearance/transfer.js'
import {normalizeGroomPhoto,photoGrids,samplePhoto} from '../../src/portrait/photo-field.js'
import {createGroomSampler} from '../../src/portrait/face-groom.js'
import {browField,browResidual,browTrials,hairEvidence} from '../../src/app/auto-align/brow-field.js'
import {lowerEvidence,lowerLoss,preserveMustache,searchLowerHair,selectedHair} from '../../src/app/auto-align/lower-hair-fit.js'

const bounds=()=>[-55,-69]
const edges=[-1,1].flatMap(side=>Array.from({length:25},(_,i)=>{
  const x=side*(10+2*i)*.001
  return [x,1.629,0,x,1.621,0]
}).flat())
const atlas=(mode='strands',light=1)=>Array.from({length:n*n},(_,i)=>{
  const [a,y]=location(i),x=Math.abs(a)
  let intensity=light*146*(1+.23*a/65)
  const brow=Math.abs(y-25)<4&&x<60&&x>=10&&!(x>31&&x<37&&a>0)
  const lip=y< -43&&y> -54&&x<24
  const beard=y< -75&&x<52||y< -47&&x>33&&x<56
  if(brow||lip||beard){
    if(mode==='shadow')intensity*=.53
    if(mode==='strands')intensity*=.54+.21*Math.cos((x+(brow&&a>0?-y:y))*2.7)
  }
  return [1.1*intensity,.96*intensity,.85*intensity]
})
const ink=atlas(),sample=hairEvidence(ink)
const {field}=browField(sample,edges,[15,15])
const look={faceFidelity:true,faceGroomPhoto:{brow:field}}

test('photographic brow field resolves asymmetric flow, interrupted coverage and exposure',()=>{
  const left=samplePhoto(look,'brow',1,.33,0),right=samplePhoto(look,'brow',-1,.33,0)
  assert.ok(left.confidence>.7&&right.confidence>.7)
  assert.ok(left.dx>.6&&left.dy>.6&&right.dx>.6&&right.dy<-.6)
  assert.equal(samplePhoto(look,'brow',1,.5,0).density,0)
  assert.ok(samplePhoto(look,'brow',-1,.5,0).density>.7)
  const dim=browField(hairEvidence(atlas('strands',.67)),edges,[15,15])
  const value=samplePhoto({...look,faceGroomPhoto:{brow:dim.field}},'brow',1,.33,0)
  assert.ok(value.confidence>.65&&Math.abs(value.density-left.density)<.02)
  assert.equal(samplePhoto({...look,faceFidelity:false},'brow',1,.33,0),undefined)
})

test('an occluded side retains its own previous field, never a mirrored substitute',()=>{
  const old=field[0].map(()=>1)
  const result=browField(sample,edges,[0,12],[old,null])
  assert.deepEqual(result.field[0],old)
  assert.deepEqual(result.field[1],field[1])
  assert.equal(browField(sample,edges,[0,12]).field[0],null)
})

test('manual brush can refill and reorient a local photo gap',()=>{
  const position=[.034,1.625,.1]
  const photo=samplePhoto(look,'brow',1,.5,0)
  const brush=createGroomSampler({faceGroom:[
    {region:'brows',tool:'density',value:1.5,radius:2,strength:1,points:[position]},
    {region:'brows',tool:'comb',radius:2,strength:1,points:[position,[.034,1.63,.1]]}
  ]},'brows')
  const result=brush(position,1,{density:photo.density,direction:[photo.dx,photo.dy,0],weight:photo.confidence})
  assert.equal(result.density,1.5)
  assert.deepEqual(result.direction,[0,1,0])
  assert.equal(result.weight,1)
  assert.equal(photo.density,0)
})

test('dark regions with smooth interiors and sharp outlines cannot authorize facial hair',()=>{
  for(const mode of ['blank','shadow']){
    const measure=hairEvidence(atlas(mode))
    for(const region of ['mustache','beard'])assert.equal(lowerEvidence(measure,region,bounds),undefined)
  }
})

const image=atlas=>({width:n,height:n,data:Uint8ClampedArray.from(atlas.flatMap(rgb=>[...rgb,255]))})
const uv={depth:new Float32Array(n*n).fill(1),u:Float32Array.from({length:n*n},(_,i)=>i%n),
  v:Float32Array.from({length:n*n},(_,i)=>Math.floor(i/n))}
const state={head:{},look:{...look,beardDensity:0,beardCheeks:0,beardMustacheDensity:-1,beardMustache:80,mustacheLinked:true}}
test('lower-face light-normalized comparison accepts a matching render and rejects an unchanged one',async()=>{
  const before=structuredClone(state),bare=image(atlas('blank')),hair=image(ink)
  const step=async()=>{},layers={}
  for(const region of ['mustache','beard']){
    const target=lowerEvidence(sample,region,bounds)
    assert.ok(target.samples>12)
    const loss=lowerLoss(target,uv,{x:0,y:0,width:n,height:n})
    assert.ok(loss(hair)<.02*loss(bare))
    const render=s=>s.look.faceGroomPhoto?.[region]?hair:bare
    const result=await searchLowerHair(state,target,loss,render,step)
    assert.ok(result.info.end<result.info.start)
    assert.equal(await searchLowerHair(state,target,loss,()=>bare,step),undefined)
    const value=samplePhoto(result.state.look,region,1,11,region==='mustache'?-48:-85)
    assert.ok(value.dy<-.6&&value.dx>.6&&value.confidence>.5)
    layers[region]=result
  }
  assert.deepEqual(state,before)
  assert.equal(selectedHair(state,layers,new Set(['beard'])).look.beardMustacheDensity,0)
  assert.equal(selectedHair(state,layers,new Set(['mustache'])).look.beardDensity,0)
  assert.deepEqual(selectedHair(state,layers,new Set()),state)
  const both=selectedHair(state,layers,new Set(['mustache','beard'])).look
  assert.ok(both.beardDensity>0&&both.beardMustacheDensity>0)
  assert.equal(both.mustacheLinked,false)
  assert.ok(both.beardCheeks>0)
  assert.equal(both.faceGroomPhoto.brow,field)
  const current=project('neutral')
  Object.assign(current.look,both)
  const restored=normalizeProject(JSON.parse(JSON.stringify(current)))
  assert.deepEqual(restored.look.faceGroomPhoto,both.faceGroomPhoto)
  assert.equal(restored.look.faceFidelity,true)
})

test('beard-only preview freezes a linked mustache finish, coverage and length on a copy',()=>{
  const original={beardDensity:75,beardMustache:80,beardColor:'#502814',beardGray:80,beardLengthMm:5}
  const copy=preserveMustache(original)
  assert.equal(copy.beardMustacheDensity,60)
  assert.equal(copy.mustacheLengthMm,5)
  assert.equal(copy.mustacheLinked,false)
  assert.equal(copy.mustacheColor,original.beardColor)
  assert.equal(copy.mustacheGray,original.beardGray)
  assert.ok(!('mustacheLengthMm' in original))
  const guide=preserveMustache({...original,beardDensity:0,faceGroom:[{region:'mustache',tool:'guide'}]})
  assert.equal(guide.mustacheLinked,false)
  assert.equal(guide.mustacheColor,original.beardColor)
})

test('photo fields round-trip without aliasing, reject invalid values and cancel opposed strokes',()=>{
  const checked=normalizeGroomPhoto(look.faceGroomPhoto)
  assert.deepEqual(checked,look.faceGroomPhoto)
  assert.notEqual(checked.brow[0],field[0])
  for(const invalid of [NaN,Infinity,201,-1,.5,'33']){
    checked.brow[0][0]=invalid
    assert.equal(normalizeGroomPhoto(checked),null)
  }
  assert.equal(normalizeGroomPhoto({brow:[[100],null]}),null)
  const {width,height}=photoGrids.brow
  const half=Array.from({length:width*height},(_,i)=>[100,i%width===0?-96:96,0]).flat()
  const value=samplePhoto({...look,faceGroomPhoto:{brow:[half,null]}},'brow',-1,.5/(width-1),0)
  assert.equal(value.confidence,0)
  assert.equal(value.density,1)
})


test('rendered residuals recover a central break and taper the tail without a detached tuft',()=>{
  const rows=Array.from({length:21},(_,i)=>({
    u:i*10,w:1,ref:{mass:i===11||i===12||i===20?0:4},draw:{mass:4}
  }))
  const {residual,gap}=browResidual(field,[[],rows],i=>(i%25)*10,300,0)
  assert.equal(gap,true)
  assert.deepEqual(residual[0],field[0])
  const density=i=>residual[1][i*3]
  assert.equal(density(11),0)
  assert.equal(density(12),0)
  assert.equal(density(8),100)
  assert.equal(density(24),0)
  const base={...look,browFill:65}
  assert.ok(browTrials(base,{field,residual,gap},true).every(row=>row.browFill===0))
  assert.ok(browTrials(base,{field,residual,gap},false).every(row=>row.browFill===65))
  assert.equal(base.browFill,65)
})
