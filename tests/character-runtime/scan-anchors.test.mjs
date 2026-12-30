import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {OrthographicCamera} from 'three'
import {fitAnchors,fitTemplateSamples,fitScanCurves,scanControls} from '../../scripts/character-runtime/scan-anchors.mjs'
import {scanRole,scanMasks,decodeScanPasses} from '../../src/conform/custom/regions.js'
import {anchorTable,constrainPoint,pullPoint,scanPoint} from '../../src/conform/custom/anchors.js'
import {contourSamples} from '../../src/character/contour-samples.js'
import {readPins} from '../../src/conform/scan-pins.js'
import {templateSamples} from '../../src/conform/fit-template.js'

const near=(a,b,tolerance=1e-10)=>assert.ok(Math.abs(a-b)<tolerance,`${a} vs ${b}`)
const surface={originMesh:Float64Array.of(0,0,0, .004,0,0, 0,.003,0, 0,0,.1, .02,0,.1, 0,.02,.1),
  triangles:Uint32Array.of(0,1,2, 3,4,5, 0,3,1),vertexCount:6}

test('calibrated triangle points follow the mesh while both saved names and indices remain usable',()=>{
  const points=[{index:0,name:'tip'},{index:3,name:'toe'}]
  const {marks,summary}=fitAnchors(surface,3,points)
  const anchors=anchorTable(marks,6,3)
  assert.equal(summary.count,2)
  near(summary.maxMm,.09)
  assert.equal(anchors.size,2)
  const p=surface.originMesh.slice(),anchor=anchors.get(0)
  const q=scanPoint(p,0,anchor)
  near(Math.hypot(...q),.00002)
  p[3]+=.01
  near(scanPoint(p,0,anchor)[0]-q[0],.01*anchor[2])
  assert.deepEqual(scanPoint(p,0),[0,0,0])
  const position=[1,2,3]
  assert.deepEqual(readPins([{name:'tip',position},{index:3,position}],marks),[{index:0,position},{index:3,position}])
  assert.throws(()=>anchorTable([{index:0,anchor:[1,3,.1,.2]}],6,3),/support/)
  assert.throws(()=>anchorTable([{index:0,anchor:[1,2,.1,NaN]}],6,3),/support/)
  assert.throws(()=>fitAnchors(surface,3,marks),/anchor/)
  assert.throws(()=>fitAnchors(surface,3,[{index:10}]),/anchor/)
})

test('weighted pin updates conserve the residual and hard refinement reaches the target',()=>{
  const p=surface.originMesh.slice(),anchor=[1,2,.2,.15]
  const target=[.1,.2,.3],rows=[]
  constrainPoint(p,0,anchor,...target,4,(...row)=>rows.push(row))
  const point=scanPoint(p,0,anchor)
  near(rows.reduce((sum,row)=>sum+row[4],0),4)
  for(const [i,...row] of rows)for(let d=0;d<3;d++)near(row[d]-p[3*i+d],target[d]-point[d])
  pullPoint(p,0,anchor,target,10,0)
  scanPoint(p,0,anchor).forEach((x,d)=>near(x,target[d]))
  const legacy=Float64Array.of(0,0,0)
  pullPoint(legacy,0,undefined,[1,2,3],3,1)
  assert.deepEqual([...legacy],[.75,1.5,2.25])
})

test('arc spacing moves interior knots along the original path and leaves both corners fixed',()=>{
  const path={indices:[0,1,2]}
  const result=fitScanCurves(surface,[path],3)
  assert.deepEqual(result,{paths:1,knots:3,moved:1,maxMm:.04})
  const [a,b,c]=contourSamples(path,surface.originMesh)
  assert.deepEqual(a.toArray(),[0,0,0])
  assert.deepEqual(c.toArray(),[0,.003,0])
  near(Math.hypot(b.x-.004,b.y),.00004)
  path.arc[1]=.2
  assert.throws(()=>contourSamples(path,surface.originMesh),/fraction/)
})

test('sparse scans only constrain observed vertices and old masks remain readable',()=>{
  const mask=Uint8Array.of(1,1,1,0,1,1)
  const known=Uint8Array.of(1,0,0,1,1,1)
  for(const version of [undefined,1]){
    assert.deepEqual([...templateSamples({combined:mask,version},known,false)],[1,0,0,0,1,1])
    const few=Uint8Array.of(0,0,0,1,1,1)
    assert.deepEqual(templateSamples({body:mask,version},few,true),few)
  }
  assert.throws(()=>templateSamples({combined:mask,version:2},known,false),/mask/)
  assert.throws(()=>templateSamples({combined:new Uint8Array(known.length)},known,false),/too few/)
  assert.throws(()=>templateSamples({body:Uint8Array.of(2)},Uint8Array.of(1),true),/mask/)
})

test('geodesic cells preserve sample budgets and the shared seam on a synthetic split grid',()=>{
  const p=[],triangles=[]
  for(let y=0;y<3;y++)for(let x=0;x<7;x++)p.push(.01*x,.01*y,0)
  for(let x=0;x<6;x++)for(let y=0;y<2;y++){
    const i=7*y+x
    triangles.push(i,i+1,i+7, i+1,i+8,i+7)
  }
  const grid={originMesh:Float32Array.from(p),triangles:Uint32Array.from(triangles),vertexCount:21,headEnd:36}
  const mask=(...ids)=>Uint8Array.from({length:21},(_,i)=>+ids.includes(i))
  const input={combined:mask(0,3,6),body:mask(3,6)}
  const {record,summary}=fitTemplateSamples(grid,input)
  assert.deepEqual(summary,{combined:{count:3,replaced:2},body:{count:2,replaced:1}})
  assert.deepEqual(record.combined,mask(8,3,12))
  assert.deepEqual(record.body,mask(3,12))
  assert.deepEqual(input.combined,mask(0,3,6))
  assert.deepEqual(fitTemplateSamples(grid,input).record,record)
  assert.throws(()=>fitTemplateSamples(grid,record),/masks/)
  assert.throws(()=>fitTemplateSamples(grid,{...input,body:mask(0,3,6)}),/domain/)
})

test('the hand transition shares local controls without releasing wrists in the body pass',()=>{
  const b={vertexCount:2,shapeCount:3,regionNames:['hand','foot'],masks:Uint8Array.of(0,255,0,0),
    basisOffsets:[0,2,4],basisIds:[0,1,1,2],basis:[1,0,0,1,0,0,1,0,0,1,0,0]}
  const names=['local_back_0','local_wrist_l_0','local_hand_l_0','pose_driver_head.rx','pose_driver_hand_l.rx',
    'pose_driver_thumb_01_l.rx','pose_driver_ball_l.rx','global_0']
  assert.deepEqual(scanControls(b,names),{full:[0,1,3,4,7],bodyOnly:[0,6,7],extremities:[1,2,4,5,6]})
})

test('old and current pass names decode the same regions and inverse constraints',()=>{
  const b={vertexCount:3,regions:{hand:[0,.3,0],foot:[0,0,.7]}}
  const old=['toes_fingers_invert','body_only','toes_fingers','full_refinement','hands_feet','body_only_no_finger_toes']
  const current=old.map(scanRole)
  assert.deepEqual(scanMasks(b,1,old),scanMasks(b,1,current))
  const record={version:1,fields:new Float32Array(scanMasks(b,1,old).buffer).slice(3)}
  assert.deepEqual(decodeScanPasses(record,3,old),decodeScanPasses(record,3,current))
  assert.throws(()=>decodeScanPasses(record,3,[...old.slice(0,-1),'digits']),/layout/)
})

// A synthetic camera with distinct surface, face and contour sampling.
const hooks=registerHooks({load(url,context,next){
  if(url.endsWith('/conform/custom/presets.js'))return {format:'module',shortCircuit:true,source:`
    export const customFaceLandmarks=[{index:2,name:'corner',anchor:[0,1,.1,.1]}]
    export const customKeypoints=[{index:0,anchor:[1,2,.1,.1]}]
    export const faceVertexCount=3,controlGroups={},maskNames=['wholeSurface'],pipelines={}
    export const customFaceCurves=[{name:'arch',indices:[0,1,2],arc:[0,.05,0]}]
  `}
  return next(url,context)
}})
const {cameraForScan,projectScanPoint,packViews}=await import('../../src/conform/custom/camera.js')
const {scanCamera}=await import('../../src/conform/custom/scan-camera.js')
hooks.deregister()
test('registration and projected residuals use the same support as the displayed guides',()=>{
  const camera=new OrthographicCamera(-2,2,2,-2,.1,100)
  camera.position.z=5
  const view=cameraForScan(camera,400,400)
  const positions=Float32Array.of(-1,-1,0, 1,-1,0, 0,1,0)
  const xyz=i=>scanPoint(positions,i),project=p=>projectScanPoint(view,p)
  const first=scanPoint(positions,0,[1,2,.1,.1]),last=scanPoint(positions,2,[0,1,.1,.1])
  view.constraints=[{index:0,screenPosition:project(first).screenPosition}]
  view.landmarks=[{name:'corner',position:project(last).position}]
  view.curves=[{name:'arch',points:[xyz(0),[.95,-.9,0],xyz(2)].map(p=>project(p).position)}]
  const model={base:positions,jointBase:new Float32Array(6),jointRotation:Float32Array.of(0,0,0,1,0,0,0,1)}
  const cam=scanCamera(model,packViews([view]),()=>({positions}))
  cam.report(0,positions,null)
  for(const k of [1,3,13])near(cam.stats[k],0,1e-6)
  const pins=Float32Array.of(0,...first,1,...xyz(1),2,...xyz(2))
  const hit=scanCamera(model,packViews([]),()=>({positions})).align(pins)
  near(hit.scale,1,1e-6)
  assert.ok(hit.translationCm.every(v=>Math.abs(v)<1e-6))
})
