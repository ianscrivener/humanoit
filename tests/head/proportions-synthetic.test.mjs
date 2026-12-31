import test from 'node:test'
import assert from 'node:assert/strict'
import {HEAD,JOINTS,LEFT,LIDS,LASH} from '../../src/head/archive.js'
import {proportionFit} from '../../src/head/proportions.js'

const ids={crown:1000,mirrorCrown:1001,side:1002,mirrorSide:1003,masked:1004,neck:1005,
  ear:1006,earMate:1007,tragus:22111,tragusMate:22112,lobe:4384,lobeMate:4385,
  lower:1012,unweighted:1013,dental:HEAD,headJoint:86,lowerJoint:87,earJoint:88,bodyJoint:85}
const mirror=new Map([[ids.tragus,ids.tragusMate],[ids.tragusMate,ids.tragus],
  [ids.lobe,ids.lobeMate],[ids.lobeMate,ids.lobe]])

function fixture(){
  const anchor=new Float64Array(HEAD*3)
  const place=(id,x,y,z)=>anchor.set([x/1000,(1600+y)/1000,z/1000],3*id)
  place(ids.crown,20,90,64);place(ids.mirrorCrown,-20,90,64)
  place(ids.side,60,42,50);place(ids.mirrorSide,-60,42,50)
  place(ids.masked,15,45,72);place(ids.neck,0,-150,0)
  place(ids.ear,48,18,58);place(ids.earMate,-48,18,58);place(ids.unweighted,48,18,58)
  place(ids.lower,0,-25,72)
  place(ids.tragus,40,18,72);place(ids.tragusMate,-40,18,72)
  place(ids.lobe,48,0,72);place(ids.lobeMate,-48,0,72)
  // The production field samples these exact template landmarks.
  place(17148,0,15,72);place(12691,0,0,72);place(16958,0,-40,72)
  const native=new Float64Array((LIDS+LASH)*3)
  // The tooth and a head joint sample the same calibrated lower-face location.
  native.set([0,157.5,7.2],3*ids.dental)
  const bindOrigin=new Float64Array(JOINTS*3)
  bindOrigin.set([2,169,6.4],3*ids.headJoint)
  bindOrigin.set([0,157.5,7.2],3*ids.lowerJoint);bindOrigin.set([4.8,161.8,5.8],3*ids.earJoint)
  bindOrigin.set([12,167,7.2],3*ids.bodyJoint)
  const mask=new Uint8Array(HEAD)
  for(const id of [ids.crown,ids.mirrorCrown,ids.side,ids.mirrorSide,ids.neck,
    ids.ear,ids.earMate,ids.tragus,ids.tragusMate,ids.lobe,ids.lobeMate,ids.lower,ids.unweighted])mask[id]=1
  const ear_L={ids:[JOINTS+ids.ear,JOINTS+ids.masked,ids.bodyJoint,ids.earJoint,JOINTS+ids.unweighted],
    weights:new Float32Array([1,1,1,1,0])}
  const ear_R={ids:[JOINTS+ids.earMate],weights:new Float32Array([1])}
  const db={fit:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1],native,bindOrigin,mask,
    symmetry:{vertex:id=>mirror.get(id)??id},byName:{ear_L,ear_R}}
  const base=new Float64Array((JOINTS+LIDS+LASH)*3)
  base.set([.125,-.25,.5],3*(JOINTS+LEFT))
  return {fit:proportionFit(db,anchor),base,anchor,db}
}

const skin=id=>JOINTS+id
function point(values,id){return Array.from(values.slice(3*id,3*id+3))}
function delta(values,base,id){return point(values,id).map((value,axis)=>value-base[3*id+axis])}
function maxAbs(values){return values.reduce((m,v)=>Math.max(m,Math.abs(v)),0)}
const settings=(side,values)=>({left:side==='left'?values:{},right:side==='right'?values:{}})

test('crown height mirrors bilateral controls, moves its head joint, and leaves teeth unchanged',()=>{
  const {fit,base}=fixture(),out=fit(base,settings('left',{crownHeight:100}))
  assert.notStrictEqual(out,base)
  const left=delta(out,base,skin(ids.crown))
  assert.ok(left[1]>0)
  assert.deepEqual(delta(out,base,skin(ids.mirrorCrown)),[0,0,0])
  assert.deepEqual(delta(out,base,ids.headJoint),left)
  assert.deepEqual(delta(out,base,JOINTS+ids.dental),[0,0,0])
  const bilateral=fit(base,{left:{crownHeight:100},right:{crownHeight:100}})
  assert.deepEqual(delta(bilateral,base,skin(ids.mirrorCrown)),left)
  assert.deepEqual(delta(bilateral,base,skin(ids.crown)),left)
  assert.deepEqual(point(base,skin(ids.crown)),[0,0,0])
})
test('upper width uses the anchor side and mirrored side with opposite outward displacement',()=>{
  const {fit,base}=fixture(),left=fit(base,settings('left',{crownWidth:100}))
  assert.ok(delta(left,base,skin(ids.side))[0]>0)
  assert.equal(delta(left,base,skin(ids.mirrorSide))[0],0)
  const right=fit(base,settings('right',{crownWidth:100}))
  assert.ok(delta(right,base,skin(ids.mirrorSide))[0]<0)
  assert.equal(delta(right,base,skin(ids.side))[0],0)
  assert.equal(delta(left,base,skin(ids.side))[0],-delta(right,base,skin(ids.mirrorSide))[0])
})

test('lower face length shares its downward displacement across skin, teeth and the matching head joint',()=>{
  const {fit,base}=fixture(),out=fit(base,settings('left',{lowerFaceLength:100}))
  const skinDelta=delta(out,base,skin(ids.lower))
  assert.ok(skinDelta[1]<0)
  assert.deepEqual(delta(out,base,JOINTS+ids.dental),skinDelta)
  assert.deepEqual(delta(out,base,ids.lowerJoint),skinDelta)
})

test('masked and neck landmarks, eye coordinates and body joints below the head boundary remain unchanged',()=>{
  const {fit,base}=fixture(),out=fit(base,settings('left',{crownHeight:100,lowerFaceLength:100}))
  assert.deepEqual(point(out,skin(ids.masked)),point(base,skin(ids.masked)))
  assert.deepEqual(point(out,skin(ids.neck)),point(base,skin(ids.neck)))
  assert.deepEqual(point(out,JOINTS+LEFT),point(base,JOINTS+LEFT))
  assert.deepEqual(point(out,ids.bodyJoint),point(base,ids.bodyJoint))
})

test('ear controls only move weighted eligible vertices in the selected ear patch',()=>{
  const {fit,base}=fixture(),out=fit(base,settings('left',{earFlare:100,earScale:100,earLift:100}))
  assert.ok(maxAbs(delta(out,base,skin(ids.ear)))>0)
  assert.deepEqual(point(out,skin(ids.earMate)),point(base,skin(ids.earMate)))
  assert.deepEqual(point(out,skin(ids.masked)),point(base,skin(ids.masked)))
  assert.deepEqual(point(out,ids.bodyJoint),point(base,ids.bodyJoint))
  assert.deepEqual(point(out,skin(ids.unweighted)),point(base,skin(ids.unweighted)))
  assert.deepEqual(point(out,ids.headJoint),point(base,ids.headJoint))
  const earDelta=delta(out,base,skin(ids.ear)),jointDelta=delta(out,base,ids.earJoint)
  for(let i=0;i<3;i++)assert.ok(Math.abs(earDelta[i]-jointDelta[i])<1e-6)
})

test('zero controls return the original base without mutation; active controls allocate a result',()=>{
  const {fit,base}=fixture(),before=base.slice()
  assert.strictEqual(fit(base),base)
  assert.strictEqual(fit(base,settings('left',{crownHeight:0,earFlare:0})),base)
  assert.deepEqual(base,before)
  const out=fit(base,settings('left',{crownHeight:1}))
  assert.notStrictEqual(out,base)
  assert.deepEqual(base,before)
})

test('extreme finite and non-finite slider values produce finite bounded deformation',()=>{
  const {fit,base}=fixture()
  for(const value of [-1e300,-Number.MAX_VALUE,Number.MAX_VALUE,Infinity,-Infinity,NaN]){
    const out=fit(base,settings('left',{crownHeight:value,crownWidth:value,lowerFaceLength:value,
      earFlare:value,earScale:value,earLift:value}))
    assert.ok(out.every(Number.isFinite),String(value))
    assert.ok(maxAbs(out)<3,`${value}: ${maxAbs(out)}`)
    if(Number.isNaN(value))assert.strictEqual(out,base)
    if(value===-1e300||value===-Number.MAX_VALUE||value===-Infinity)
      assert.deepEqual(out,fit(base,settings('left',{crownHeight:-100,crownWidth:-100,lowerFaceLength:-100,
        earFlare:-100,earScale:-100,earLift:-100})))
    if(value===Number.MAX_VALUE||value===Infinity)
      assert.deepEqual(out,fit(base,settings('left',{crownHeight:100,crownWidth:100,lowerFaceLength:100,
        earFlare:100,earScale:100,earLift:100})))
  }
})
