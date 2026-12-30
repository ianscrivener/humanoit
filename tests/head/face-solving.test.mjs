import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Euler,Matrix4,Vector3} from 'three'
import {readHead,JOINTS} from '../../src/head/archive.js'
import {readLibrary} from '../../src/head/library.js'
import {markerSet} from '../../src/head/landmarks.js'
import {createIdentity} from '../../src/head/identity.js'
import {createRegions} from '../../src/head/regions.js'
import {createDmt,encodeMarkers,packRegions} from '../../src/head/dmt.js'
import {readFaceFitModel,faceFitMask} from '../../src/conform/face-fit-model.js'
import {bindFaceModel} from '../../src/conform/face-projection.js'
import {solveAlignment} from '../../src/conform/alignment.js'
import {anchors,featureMarks,prepare,register} from '../../src/precision/solve/surface.js'
import {setFaceBlend} from '../../src/head/operations.js'
import {project,calculate} from '../../src/app/models.js'
import {rig} from '../../scripts/qa/shape.mjs'

const db=await readHead()
readLibrary(db)
const listing=markerSet(db),identity=createIdentity(db,listing)
const model=bindFaceModel(db,await readFaceFitModel())
const regions=createRegions(model,db),dmt=createDmt(model)
const close=(x,y,tol=1e-6)=>assert.ok(Math.abs(x-y)<tol,x+' != '+y)
const point=(s,id)=>s[db.byName[id].index]

test('alignment recovers a half turn, ignores masked outliers and preserves input arrays',async()=>{
  const mask=await faceFitMask()
  assert.equal(mask.reduce((a,b)=>a+b,0),22500)
  const a=[0,1,0, 0,0,1, 2,0,0, 1,1,1, -1,0,0],b=[]
  const matrix=new Matrix4().makeRotationX(Math.PI).setPosition(1.2,4.3,-1)
  for(let i=0;i<a.length;i+=3)new Vector3().fromArray(a,i).multiplyScalar(.38).applyMatrix4(matrix).toArray(b,i)
  b[12]=400
  const original=a.slice(),fit=solveAlignment(a,b,{mask:[1,1,1,1,0]})
  assert.deepEqual(a,original)
  close(fit.scale,.38)
  fit.matrix.forEach((x,i)=>close(x,matrix.elements[i]))
  assert.throws(()=>solveAlignment(a,b,{mask:[0,0,0,0,0]}),/Cannot align/)
})

test('seven precision marks recover a planar scan registration and reject a missed mark',async()=>{
  const plane=prepare({positions:Float32Array.of(-1,-1,0, 1,-1,0, 1,1,0, -1,1,0),triangles:Uint32Array.of(0,1,2,0,2,3)})
  const points={},p=new Float64Array(db.mask.length*3)
  for(const [j,[id]] of anchors.entries()){
    const x=(j-3)*80,y=j%2?90:-120
    points[id]=[449.5+.9*x,449.5-.9*y]
    p.set([.00012*x,1.602+.00012*y,.055],3*id)
  }
  const fit=await register(plane,p,points)
  close(fit.rms,0)
  close(fit.matrix[0],.12)
  assert.equal(fit.landmarks.length,7)
  // Optional feature marks reach the solver without moving the alignment.
  const [corner]=featureMarks[0]
  const detailed=await register(plane,p,{...points,[corner]:[430,530]})
  assert.deepEqual(detailed.matrix,fit.matrix)
  assert.equal(detailed.landmarks.length,8)
  assert.equal(detailed.landmarks[7].i,corner)
  close(detailed.landmarks[7].target[0],fit.matrix[0]*(430.5-450)/.9+fit.matrix[12])
  points[anchors[0][0]]=[-500,-500]
  await assert.rejects(register(plane,p,points),/Off the surface/)
})

test('bounded and soft translations reflect absolute centres and retain outlying imported poses',()=>{
  const state=identity({}),info=regions.bounds(state,'eye_L')
  regions.transform(state,'eye_L',2,[20,0,0])
  const a=regions.bounds(state,'eye_L'),b=regions.bounds(state,'eye_R')
  close(a.translation[0],info.max[0])
  for(let k=0;k<3;k++)close(a.origin[k]*10+a.translation[k],(k?1:-1)*(b.origin[k]*10+b.translation[k]))
  regions.transform(state,'eye_L',1,[3,0,0],{symmetry:false})
  const outside=point(state,'eye_L').translation[0]
  assert.ok(outside>info.max[0]&&outside<info.max[0]+3)
  regions.transform(state,'eye_L',2,[200,0,0],{symmetry:false})
  close(point(state,'eye_L').translation[0],outside)
  regions.transform(state,'nose',3,[2,4,5])
  const center=regions.bounds(state,'nose')
  close(center.origin[0]*10+center.translation[0],0)
  close(center.rotation[1],0);close(center.rotation[2],0)
})

test('regional blend uses both original neighbours and preserves donor geometry and the neck',()=>{
  const left=identity({}),right=identity({}),donor=identity({})
  point(donor,'cheekbone_L').translation[0]=2
  point(donor,'cheekbone_R').translation[0]=-2
  point(donor,'neck').scale=1.2
  const saved=packRegions(donor),sources=[{src:donor,weight:.7}]
  regions.blend(left,'cheekbone_L',sources)
  regions.blend(right,'cheekbone_R',sources)
  assert.deepEqual(packRegions(left),packRegions(right))
  assert.ok(point(left,'cheekbone_L').translation[0]>1)
  regions.blend(left,'global',sources)
  assert.equal(point(left,'neck').scale,1)
  regions.blend(left,'neck',sources,'both',false,true)
  close(point(left,'neck').scale,1.14)
  assert.deepEqual(packRegions(donor),saved)
})

test('direct drags use the rotated local symmetry plane and preserve ordered commands',()=>{
  const markers=listing.markers(),pairs=encodeMarkers(markers)
  const i=markers.findIndex(m=>m.vertex===17088)
  const state=identity({}),q=new Euler(.3,.2,.1,'ZYX')
  for(const p of state)p.quaternion.setFromEuler(q)
  const axis=new Vector3(1,0,0).applyEuler(q),params=packRegions(state)
  const drag=Float32Array.of(i,...axis.toArray(),1)
  const locked=dmt.solve(pairs,params,drag)
  locked.forEach((x,j)=>close(x,params[j]))
  drag[4]=0
  const free=dmt.solve(pairs,params,drag)
  assert.ok(free.some((x,j)=>Math.abs(x-params[j])>.01))
  const second=Float32Array.of(i,0,1,-1,1)
  const twice=dmt.solve(pairs,params,Float32Array.of(...drag,...second))
  assert.deepEqual(twice,dmt.solve(pairs,free,second))
  assert.deepEqual(params,packRegions(state))
  assert.throws(()=>dmt.solve(pairs,params,Float32Array.of(-1,0,1,0,1)),/landmark/)
})

test('a landmark edit and its mirrored partner affect only the selected patches',()=>{
  const markers=listing.markers(),i=markers.findIndex(m=>m.vertex===4050)
  const state=identity({}),initial=regions.geometry(state)
  const opposite=db.mirror[4050]
  const displacement=(delta,v)=>delta[(JOINTS+v)*3+1]*10
  dmt.forward(state,markers,Float32Array.of(i,0,2,0,1))
  const delta=regions.geometry(state)
  assert.ok(displacement(delta,4050)>.2)
  assert.ok(displacement(delta,opposite)>.2)
  close(displacement(delta,16958),0)
  assert.deepEqual(regions.geometry(identity({})),initial)
})

test('Petite keeps its rest mesh on loading face tools and reopens a multi-step edit',async()=>{
  const body=await rig(),head=await body.enableHead()
  const projectState=project('asian'),original=projectState.head
  const before=calculate(body,projectState),neutral=head.neutral(original)
  await Promise.all([head.enableCreator(),head.enablePicking(),head.enableCreator()])
  assert.deepEqual(calculate(body,projectState).restPositions,before.restPositions)
  const nose=head.markers(original).find(m=>m.vertex===17088)
  const eye=head.gizmos.find(m=>m.id==='eye_L')
  const edit=structuredClone(original)
  head.stroke(edit,original,nose,[0,1,3])
  assert.ok(head.neutral(edit).head[3*nose.vertex+2]>neutral.head[3*nose.vertex+2])
  head.editRegion(edit,structuredClone(edit),eye,'translation',[1,2,-.1])
  close(head.transformInfo(edit,'eye_L').translation[0],1)
  setFaceBlend(edit,structuredClone(edit),'cheekbone_L',[{preset:'mira',weight:.6}])
  edit.precision={version:1,points:{17088:[0,0,1,25]}}
  const fitted=head.neutral(edit)
  assert.notDeepEqual(calculate(body,{...projectState,head:edit}).restPositions,before.restPositions)
  const key='dna:'+'a'.repeat(64)
  await head.openFaceState(key,await head.archiveFace(edit))
  const reopened=head.neutral({preset:key})
  for(const part of ['head','teeth','eyeLeft','eyeRight','joints']){
    const maxMm=reopened[part].reduce((max,x,i)=>Math.max(max,10*Math.abs(x-fitted[part][i])),0)
    assert.ok(maxMm<.001,part+' shifted by '+maxMm+' mm')
  }
  assert.deepEqual(head.neutral(original).head,neutral.head)
})
