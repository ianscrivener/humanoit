import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,BufferAttribute,Matrix4,Vector3} from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {data,pose} from '../../scripts/precision/measure.mjs'
import {fitSurface} from '../../src/precision/solve/fit.js'
import {anchors,centerSkull,point} from '../../src/precision/solve/surface.js'
import {vaultSamples} from '../../src/precision/solve/head-detail.js'
import {HEAD} from '../../src/head/archive.js'
function target(head){
 const p=pose(head),g=new BufferGeometry(),v=new Float32Array(3*HEAD),t=[]
 for(let i=0;i<HEAD;i++)point(p,i).toArray(v,3*i)
 for(let i=0;i<data.triangles.length;i+=3){
   const [a,b,c]=data.triangles.subarray(i,i+3)
   if(Math.max(a,b,c)<HEAD)t.push(a,b,c)
 }
 g.setAttribute('position',new BufferAttribute(v,3));g.setIndex(t)
 return new MeshBVH(g)
}
test('recover known bilateral jaw, chin, forehead and nose changes from a surface',()=>{
 const head={preset:'lena',expression:{smile:.3}}
 const copy=structuredClone(head)
 const edit={jawBorder:42,chinFold:-35,columellaTilt:48,foreheadPlane:-38}
 const bvh=target({...head,anatomy:{left:edit,right:{...edit,jawBorder:18}}})
 const {head:result,report}=fitSurface({data,pose,head,bvh,include:k=>Object.hasOwn(edit,k),penalty:.0001})
 assert.deepEqual(head,copy)
 const {history}=report
 console.log(report.changes,history.map(a=>a.validation.All.mean))
 assert.ok(history.length>=2)
 assert.ok(history.slice(1).every((s,i)=>s.loss<history[i].loss))
 assert.ok(history.at(-1).validation.All.mean<.04)
 assert.ok(Math.abs(result.anatomy.left.jawBorder-42)<5)
 assert.ok(Math.abs(result.anatomy.right.jawBorder-18)<5)
 assert.deepEqual(head.expression,result.expression)
})

test('marked eye corners stay on their scan points instead of sliding along the surface',()=>{
 const head={preset:'lena'},ids=anchors.slice(0,4).map(([i])=>i)
 const p=pose(head).slice(),bvh=target(head)
 // Same surface, with the outer corners marked 2 mm further out.
 const landmarks=ids.map((i,j)=>({i,target:point(p,i).add(new Vector3(j===0?-2:j===3?2:0,0,0)).toArray()}))
 const include=k=>/^eye|canthal|corner/i.test(k)
 const miss=report=>Math.max(...report.landmarkMm.after)
 const loose=fitSurface({data,pose,head,bvh,include,landmarks,hold:0}).report
 const held=fitSurface({data,pose,head,bvh,include,landmarks}).report
 assert.ok(miss(loose)>1.9)
 assert.ok(miss(held)<miss(loose)-.5)
 assert.equal(fitSurface({data,pose,head,bvh,include:k=>k==='eyeSize'}).report.landmarkMm,undefined)
})
test('a complete skull corrects registration yaw and shift and refuses an implausible turn',()=>{
 const head={preset:'lena'},p=pose(head).slice(),g=target(head).geometry
 const landmarks=anchors.map(([i])=>({i,target:point(p,i).toArray()}))
 const turned=deg=>{
   const matrix=new Matrix4().makeTranslation(1.5,0,60).multiply(new Matrix4().makeRotationY(deg*Math.PI/180))
     .multiply(new Matrix4().makeTranslation(0,0,-60))
   return {matrix:matrix.toArray(),rms:0,landmarks:landmarks.map(({i,target})=>
     ({i,target:new Vector3().fromArray(target).applyMatrix4(matrix).toArray()}))}
 }
 const fit=centerSkull(g,p,turned(4))
 assert.ok(Math.abs(fit.centered.yawDeg+4)<.4)
 assert.ok(fit.rms<.8)
 const wild=turned(30)
 assert.equal(centerSkull(g,p,wild),wild)
})
test('width controls cannot widen a skull that already matches the scan',()=>{
 const head={preset:'lena'},base=pose(head).slice(),bvh=target(head),skull=vaultSamples(data)
 const sides=skull.filter(s=>s.name==='Sides')
 assert.ok(sides.length>60)
 assert.ok(sides.some(s=>point(base,s.i).x<0)&&sides.some(s=>point(base,s.i).x>0))
 // A mistaken temple mark pulls outward. The measured skull resists it.
 const landmarks=sides.filter(s=>point(data.anchor,s.i).z>5).slice(0,12).map(({i})=>{
   const u=point(base,i)
   return {i,target:[u.x+Math.sign(u.x)*8,u.y,u.z]}
 })
 const spread=result=>{
   const p=pose(result.head)
   return sides.reduce((n,{i})=>n+Math.abs(point(p,i).x)-Math.abs(point(base,i).x),0)/sides.length
 }
 const include=k=>['temples','faceWidth'].includes(k)
 const free=spread(fitSurface({data,pose,head,bvh,include,landmarks,hold:2}))
 const held=spread(fitSurface({data,pose,head,bvh,include,landmarks,hold:2,skull}))
 assert.ok(free>.2,String(free))
 assert.ok(held<free*.7,held+' / '+free)
})
test('a scanned skull sets cranial depth instead of leaving the back of the head too deep',()=>{
 const head={preset:'lena'},skull=vaultSamples(data)
 const bvh=target({...head,values:{skullDepth:-70}}),include=k=>k==='skullDepth'
 // Without a scanned skull the control stays out of reach.
 assert.throws(()=>fitSurface({data,pose,head,bvh,include}),/No sliders/)
 const {head:result}=fitSurface({data,pose,head,bvh,include,skull})
 assert.ok(Math.abs(result.values.skullDepth+70)<8,String(result.values.skullDepth))
})
