import test from 'node:test'
import assert from 'node:assert/strict'
import {inferLocks,rootProjection,lockError} from '../../src/app/auto-align/brow-locks.js'
import {normalizeGroomPhoto,samplePhoto} from '../../src/portrait/photo-field.js'
import {faceDocument,faceJSON,readFaceFile} from '../../src/precision/document.js'
import {project} from '../../src/app/models.js'
import {normalizeProject} from '../../src/app/storage.js'

const anchor=[0,0,0,.05,0,0,0,.05,0]
const candidates=Array.from({length:192},(_,i)=>{
  const x=3+i%24*.65,y=3+(i>>3)%8*.64+(i%5)*.04
  const root={id:i+2560,j:0,k:3,l:6,u:x/50,v:y/50}
  return {root,t:x/30,y:(y-6)/5,position:[x*.001,y*.001,0],side:1}
})

// Render a bundle of oblique bands in three distinct image frames. The
// third projection and its angles are held out from the reconstruction.
const theta=.69
const ray=(x,y)=>x*Math.sin(theta)-y*Math.cos(theta)
function view(mask,[a,b,c,d],shade=x=>x<8?0:1,reverse=false){
  const width=240,height=170,data=new Uint8ClampedArray(4*width*height)
  const ox=reverse?200:40,oy=122
  for(let j=0,k=0;j<height;j++)for(let i=0;i<width;i++,k+=4){
    const x=((i-ox)*d-(j-oy)*b)/(a*d-b*c),y=((j-oy)*a-(i-ox)*c)/(a*d-b*c)
    const z=155+(40*Math.cos(ray(x,y)*5.5)-46)*shade(x)
    data[k]=data[k+1]=data[k+2]=z
    data[k+3]=255
  }
  return {photo:{data,width,height,reverse},mask,pixel:j=>[
    ox+1000*(a*anchor[j]+b*anchor[j+1]),oy+1000*(c*anchor[j]+d*anchor[j+1])]}
}
const front=view(1,[8,.3,-.2,-8])
const left=view(2,[-5,-1.3,-.9,-8],()=>.86,true)
const held=view(1,[6.3,-2.2,-1.42,-7.1],()=>1)

test('aligned side and front observations infer deterministic lock axes in an unseen camera',()=>{
  const fit=inferLocks(anchor,candidates,[front,left])
  assert.deepEqual(fit.rows,inferLocks(anchor,candidates.slice().reverse(),[left,front]).rows)
  assert.ok(fit.groups<fit.rows.length/2)
  const look={faceFidelity:true,faceGroomPhoto:{locks:fit.rows}}
  const errors=[]
  let recovered=0,overlap=0
  for(const c of candidates){
    const photo=samplePhoto(look,'brow',1,c.t,c.y,c.root.id)
    if(!photo)continue
    assert.equal(photo.label.source,'inferred')
    if(photo.label.views===2)recovered++
    if(photo.label.views===3)overlap++
    const {xx,xy,yx,yy}=rootProjection(anchor,c,held)
    const angle=(x,y)=>Math.atan2(yx*x+yy*y,xx*x+xy*y)
    errors.push(Math.abs(angle(photo.dx,photo.dy)-angle(Math.cos(theta),Math.sin(theta)))*180/Math.PI)
  }
  assert.ok(recovered>40&&overlap>90)
  assert.ok(errors.length>=180)
  assert.ok(errors.sort((a,b)=>a-b)[Math.floor(errors.length*.9)]<5)
  for(const v of fit.used)assert.equal(lockError(v,v.photo),0)
  assert.deepEqual(normalizeGroomPhoto(look.faceGroomPhoto),look.faceGroomPhoto)
  const state=project('neutral')
  Object.assign(state.look,look)
  assert.deepEqual(normalizeProject(JSON.parse(JSON.stringify(state))).look.faceGroomPhoto,look.faceGroomPhoto)
})

test('single borders, grazing cameras, folded triangles and the far brow provide no lock evidence',()=>{
  for(const v of [view(1,[8,0,0,-8],()=>0),view(1,[.45,0,0,-8]),view(1,[-8,0,0,-8]),{...left,mask:4}]){
    assert.equal(inferLocks(anchor,candidates,[v]),undefined)
  }
  const edge=view(1,[8,0,0,-8])
  for(let i=0;i<edge.photo.data.length;i+=4)edge.photo.data.fill(i/4%240<120?55:195,i,i+3)
  assert.equal(inferLocks(anchor,candidates,[edge]),undefined)
})

test('sparse lock validation, legacy fallback, and a complete precision document round trip',async()=>{
  const row=[23,125,80,60,1,4]
  for(const bad of [[row,row],[row.slice(1)],[[5120,93,100,0,1,1]],[[23,110,80,90,1,1]],
    [[23,90,0,99,2,4]],[[2560,90,0,99,2,4]],[[23,90,0,99,1,-1]],[[23,NaN,0,88,1,9]]]){
    assert.equal(normalizeGroomPhoto({locks:bad}),null)
  }
  const look={faceFidelity:true,faceGroomPhoto:{locks:[row]}}
  assert.equal(samplePhoto(look,'brow',-1,.5,0,25),undefined)
  assert.equal(samplePhoto(look,'brow',-1,.5,0,23).density,1.25)
  assert.equal(samplePhoto({...look,faceFidelity:false},'brow',-1,.5,0,23),undefined)
  const locks=Array.from({length:5120},(_,id)=>[id,125,80,60,1,id])
  const text=faceJSON(faceDocument({},{faceFidelity:true,faceGroomPhoto:{locks}}))
  assert.ok(text.length<160000)
  const restored=await readFaceFile(new Blob([text]))
  assert.deepEqual(restored.look.faceGroomPhoto.locks,locks)
})

test('side evidence lifts to the actual temple plane and remains subordinate to a painted guide',async()=>{
  const {createGroomSampler}=await import('../../src/portrait/face-groom.js')
  const c=candidates[0],id=c.root.id
  const tilted=[0,0,.1,.05,0,.06,0,.05,.11]
  const look={faceFidelity:true,faceGroomPhoto:{locks:[[id,62,80,60,3,id]]}}
  const p=samplePhoto(look,'brow',1,c.t,c.y,id,tilted,c.root)
  assert.ok(Math.abs(p.dz-(-.8*p.dx+.2*p.dy))<1e-8)
  assert.ok(Math.abs(Math.hypot(p.dx,p.dy,p.dz)-1)<1e-8)
  const position=[.025,1.622,.08]
  const paint=createGroomSampler({faceGroom:[
    {region:'brows',tool:'comb',strength:1,radius:3,points:[position,[.025,1.628,.08]]},
    {region:'brows',tool:'density',strength:1,radius:3,value:.15,points:[position]}
  ]},'brows')
  const result=paint(position,id,{density:p.density,direction:[p.dx,p.dy,p.dz],weight:p.confidence})
  assert.deepEqual(result.direction,[0,1,0])
  assert.ok(Math.abs(result.density-.15)<1e-8)
  assert.equal(p.density,.62)
  assert.equal(p.label.views,3)
})
