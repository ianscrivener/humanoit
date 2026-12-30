import test from 'node:test'
import assert from 'node:assert/strict'
import {Matrix4,Vector3} from 'three'
import {HEAD,JOINTS,TEETH} from '../../src/head/archive.js'
import {dentalFrames,jawMatrix} from '../../src/head/dental-frame.js'
import {migrateDentalPoints,jawCalibration} from '../../src/head/dental-placement.js'
import {fitDentalResponse} from '../../scripts/character-runtime/dental-support.mjs'
import {dentalMap} from '../../scripts/character-runtime/dental-map.mjs'
import {remapDental} from '../../src/head/dental-edits.js'
import {applyPartOffsets,checkPartOffsets,replacePartOffsets} from '../../src/head/part-offsets.js'
import {writeScanFace,importScanFace} from '../../src/state/scan-face.js'

const pins=[[0,1,2],[6,7,8]]
const slots=Array.from({length:12},(_,i)=>i)
function fixture(){
  const toothUV=new Float32Array(2*TEETH),teethMask=new Uint8Array(TEETH)
  const native=new Float32Array(3*(HEAD+TEETH)),old=new Float32Array(3*TEETH)
  const skinOffsets=new Uint32Array(HEAD+TEETH+1),skinIds=new Uint16Array(12),skinWeights=new Float32Array(12).fill(1)
  const rest=new Float64Array(3*TEETH),jawSites=[]
  for(const id of slots){
    const jaw=+(id>=6),k=id%6,y=jaw?-2:2
    const a=[[-3,0],[3,0],[0,4],[-1,2],[1,2],[0,2]][k]
    const b=[[-2,0],[3,.6],[.6,3],[-1,2],[1,2],[0,2]][k]
    old.set([a[0],y,a[1]],3*id)
    new Vector3().fromArray(old,3*id).multiplyScalar(.01).toArray(rest,3*id)
    if(k<3)jawSites.push(...rest.subarray(3*id,3*id+3))
    native.set([b[0],y+.1,b[1]],3*(HEAD+id))
    toothUV[2*id+1]=jaw?.7:.9
    teethMask[id]=1;skinOffsets[HEAD+id]=id;skinIds[id]=jaw
  }
  const db={native,teethMask,skinOffsets,skinWeights,skinIds,toothUV,dentalPins:pins,jawSites,
    jointNames:['FACIAL_C_TeethUpper','FACIAL_C_TeethLower'],fit:[1,0,0,0,0,1,0,0,0,0,1,0]}
  const frames=dentalFrames({...db,jawSites:null},rest)
  const next=native.slice(HEAD*3)
  const map=dentalMap({attachments:old,toothUV},slots,next,toothUV)
  return {db,old,next,rest,map,frames}
}
const anchor=p=>Float64Array.from(p,x=>x*.01)
function close(a,b,epsilon=1e-6){
  assert.equal(a.length,b.length)
  for(let i=0;i<a.length;i++)assert.ok(Math.abs(a[i]-b[i])<epsilon,'deviation at '+i+' = '+(a[i]-b[i]))
}

test('anisotropic jaw width and pitch survive a change of gum sampling plane',()=>{
  const {db,old,next,frames}=fixture(),copy=old.slice()
  const moved=old.slice()
  moved[0]-=.5;moved[4]+=.3;moved[8]-=.4;moved[18]+=.1
  const out=migrateDentalPoints(db,moved,frames),current=dentalFrames(db,anchor(next))
  const before=new Float32Array(3*(JOINTS+HEAD+TEETH)),delta=before.slice()
  const calibration=jawCalibration(db),offset=3*(JOINTS+HEAD)
  for(let i=0;i<old.length;i++)delta[offset+i]=moved[i]-old[i]
  const adjusted=calibration.place(before,delta)
  assert.equal(calibration.place(before,before),before)
  for(const [j,f] of frames.entries()){
    const expected=jawMatrix(f,anchor(moved)).elements
    close(jawMatrix(current[j],anchor(out)).elements,expected)
    close(jawMatrix(current[j],anchor(next.map((x,i)=>x+adjusted[offset+i]))).elements,expected)
  }
  assert.deepEqual(old,copy)
  close(migrateDentalPoints(db,old,frames),next)
  assert.throws(()=>migrateDentalPoints(db,old.subarray(3),frames),/input/)
  assert.throws(()=>migrateDentalPoints(db,old.slice().fill(NaN,2,3),frames),/input/)
  assert.throws(()=>migrateDentalPoints(db,old.slice().fill(0),frames),/placement/)
})

test('the regenerated predictor transports only the motion of the two jaws',()=>{
  const {next,db,rest,frames}=fixture(),patch={ids:[0,...slots.map(id=>HEAD+JOINTS+id)]}
  const mesh={positions:anchor(next),uv:db.toothUV},rows=3*patch.ids.length
  for(const Type of [Float32Array,Int16Array]){
    const data=new Type(2*rows).fill(11)
    for(let j=0;j<2;j++)for(const [arch,ids] of pins.entries())
      for(const i of ids)data.set([arch?4:1,j,0],j*rows+3*(i+1))
    fitDentalResponse({data,rows,rank:2},patch,slots,mesh,frames,rest,new Matrix4().makeScale(.01,.01,.01))
    for(let j=0;j<2;j++){
      const start=j*rows
      close(data.slice(start,start+3),[11,11,11])
      for(const i of slots)close(data.slice(start+3*(i+1),start+3*(i+2)),[i>=6?4:1,j,0])
    }
  }
})

test('legacy local sculpts move the correct arch and stay separate from the jaw transform',()=>{
  const {db,old,next,frames,map}=fixture()
  const moved=old.slice()
  for(const id of slots)moved[3*id]+=1
  moved[10]+=.1
  const out=migrateDentalPoints(db,moved,frames,map)
  assert.ok(out[10]-next[10]>.09)
  for(const id of slots)assert.ok(Math.abs(out[id*3]-next[id*3]-1)<1e-5)
  for(let i=18;i<36;i+=3)close(out.slice(i+1,i+3),next.slice(i+1,i+3))
  const edits=remapDental(db,moved.map((x,i)=>x-old[i]),map)
  const offsets=replacePartOffsets(undefined,{teeth:next,generatedDental:true},{teeth:next.map((x,i)=>x+edits[i])})
  assert.ok(offsets.teeth.startsWith('d2.'))
  checkPartOffsets(offsets)
  const all=new Float32Array(3*(JOINTS+HEAD+TEETH))
  close(applyPartOffsets(all,offsets).slice(3*(JOINTS+HEAD)),edits)
  assert.throws(()=>checkPartOffsets({teeth:offsets.teeth.slice(1)}),/Invalid/)
  assert.throws(()=>remapDental(db,moved,{...map,width:0}),/correspondence/)
})

test('legacy fitted faces import once and new fitted faces retain the generated order',async()=>{
  const {db,old,next,frames}=fixture()
  const snapshot={head:new Float32Array(HEAD*3),joints:new Float32Array(JOINTS*3),
    eyeLeft:new Float32Array(770*3),eyeRight:new Float32Array(770*3),teeth:old}
  let calls=0,registered
  const head={migrateDental(p){calls++;return migrateDentalPoints(db,p,frames)},
    registerNeutral(id,s){registered=s;return id}}
  const bytes=writeScanFace(snapshot)
  await importScanFace({head},bytes)
  close(registered.teeth,next)
  const generated=writeScanFace(registered,true)
  await importScanFace({head},generated)
  close(registered.teeth,next)
  assert.equal(calls,1)
  assert.equal(bytes[4],1)
  await assert.rejects(importScanFace({head:{}},generated),/attachment/)
})
