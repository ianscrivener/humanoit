import test from 'node:test'
import assert from 'node:assert/strict'
import {convertFace,convertBody} from '../../src/metahuman/convert.js'
import {estimateRaw} from '../../src/dna/estimate.js'
import {readState} from '../../src/metahuman/states.js'
import {readBodyState,readFaceState,vertices,bones} from '../../src/state/binary.js'
import {body5,face} from './fixture.mjs'

// Large arrays are compared as bytes. A failed deepEqual of them would hang.
const same=(a,b)=>a.length===b.length&&Buffer.from(a.buffer,a.byteOffset,a.byteLength).equals(Buffer.from(b.buffer,b.byteOffset,b.byteLength))

// Three controls. Control k moves the k-th thousand of vertices along axis k.
function syntheticBody(){
  const moved=3000,base=new Float32Array(3*vertices),basisOffsets=new Uint32Array(vertices+1)
  const basisIds=new Uint16Array(moved),basis=new Float32Array(3*moved)
  for(let v=0;v<vertices;v++)basisOffsets[v+1]=Math.min(v+1,moved)
  for(let v=0;v<moved;v++){basisIds[v]=Math.floor(v/1000);basis[3*v+basisIds[v]]=1}
  return {base,basis,basisIds,basisOffsets,rawNames:['a','b','c'],jointRotation:new Float32Array(4*bones).fill(.5),
    native:{archiveRaw:gui=>gui.slice(0,3)}}
}

test('the estimate keeps controls beyond six, has a ridge of one and takes up a vertical shift',()=>{
  const body=syntheticBody(),p=body.base.slice()
  for(let i=0;i<p.length;i+=3){
    if(i<3000)p[i]+=20
    p[i+1]+=4
  }
  const raw=estimateRaw(body,p)
  assert.equal(raw.length,3)
  assert.ok(Math.abs(raw[0]-20*1000/1001)<1e-4,String(raw[0]))
  assert.ok(Math.abs(raw[1])<1e-3&&Math.abs(raw[2])<1e-3,raw.join())
  // A subset names its vertices.
  const ids=Array.from({length:500},(_,i)=>2000+i),subset=new Float32Array(1500)
  for(let i=2;i<1500;i+=3)subset[i]=20
  assert.ok(Math.abs(estimateRaw(body,subset,ids)[2]-20*500/501)<1e-4)
})

test('faces of versions 1 and 2 become version 3 with the same data',()=>{
  for(const version of [1,2]){
    const bytes=face(version)
    const out=convertFace({bytes,data:readState('face',bytes)})
    const back=readFaceState(out)
    assert.equal(back.version,3)
    assert.equal(out.length,bytes.length+1)
    assert.equal(back.evaluateBody,true)
  }
  const bytes=face(3)
  assert.equal(convertFace({bytes,data:readState('face',bytes)}),bytes)
})

test('body 5 keeps surface and joints and sets grounding with the heel above zero',()=>{
  const bytes=body5(),data=readState('body',bytes),body=syntheticBody(),encoded=[],solved=[]
  data.positions[1]=.24
  const tools={
    encodeBody:(b,frame,options)=>{
      encoded.push({frame,options})
      return {version:15,gui:new Float32Array(580).fill(2),targets:[],v:new Float32Array(3*vertices),j:new Float32Array(3*bones),
        seam:new Float32Array(),positions:new Float32Array(3*vertices),joints:new Float32Array(3*bones),
        axes:new Float32Array(9*bones),delta:options.delta,floor:false,locks:[],faceBlend:1,faceState:null,scale:1,
        evaluatePose:false,type:options.type}
    },
    residuals:(b,file)=>{
      solved.push(file)
      return {v:new Float32Array(3*vertices).fill(1),j:new Float32Array(3*bones).fill(2),seam:new Float32Array()}
    }
  }
  const out=readBodyState(convertBody({bytes,data},body,tools))
  assert.deepEqual([out.version,out.type,out.delta,out.floor],[15,18,1,true])
  assert.ok(same(out.positions,data.positions))
  assert.ok(same(out.joints,data.joints))
  const [{frame,options}]=encoded
  assert.deepEqual(options,{delta:1,type:18})
  assert.ok(same(frame.restPositions,Float32Array.from(data.positions,x=>x*.01)))
  assert.ok(same(frame.restJoints,Float32Array.from(data.joints,x=>x*.01)))
  assert.ok(same(frame.restRotations,body.jointRotation))
  assert.notEqual(frame.restRotations,body.jointRotation)
  assert.equal(solved.length,1)
  assert.equal(solved[0].floor,true)
  assert.deepEqual(Array.from(solved[0].raw),[2,2,2])
  assert.ok(same(solved[0].restPositions,frame.restPositions))
  assert.equal(out.v[0],1)
  assert.equal(out.j[0],2)
})

test('current bodies pass through',()=>{
  const bytes=new Uint8Array(8)
  assert.equal(convertBody({bytes,data:{version:15}},null,{}),bytes)
})
