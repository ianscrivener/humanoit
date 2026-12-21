import test from 'node:test'
import assert from 'node:assert/strict'
import {registerHooks} from 'node:module'
import {Matrix4,OrthographicCamera,Vector3} from 'three'
import {contourGuide,hasHeadMatches,viewPins} from '../../../src/conform/scan-constraints.js'

// No installed scan profile is needed for these artificial triangles.
const hooks=registerHooks({load(url,context,next){
  if(url.endsWith('/conform/custom/presets.js'))return {format:'module',shortCircuit:true,source:`
    export const customFaceLandmarks=[{index:2,name:'pt_mouth_corner_l'}]
    export const customKeypoints=[{index:0,region:'head'},{index:1,region:'head'}]
    export const faceVertexCount=3,controlGroups={},maskNames=['full_refinement'],pipelines={}
    export const customFaceCurves=[{name:'crv_lip_upper_outer_l',indices:[0,1,2]}]
  `}
  return next(url,context)
}})
const {customKeypoints,customFaceCurves}=await import('../../../src/conform/custom/presets.js')
const {captureView,loadViews,saveViews,placeMark,moveCurve}=await import('../../../src/conform/viewpoints.js')
const {prepareFit}=await import('../../../src/conform/custom/config.js')
const {scanCamera}=await import('../../../src/conform/custom/scan-camera.js')
const {projectScanPoint,packViews}=await import('../../../src/conform/custom/camera.js')
hooks.deregister()
const vertices=Float32Array.of(-1,-1,0, 1,-1,0, 0,1,0)
const triangles=Uint32Array.of(0,1,2)
const model={base:vertices,jointBase:new Float32Array(6),jointRotation:Float32Array.of(0,0,0,1,0,0,0,1)}
function capture(){
  const camera=new OrthographicCamera(-4,4,3,-3,.1,100)
  camera.position.z=10
  camera.updateProjectionMatrix()
  return captureView(camera,800,600)
}
test('3D pairs and locked contours survive JSON reload in a different registration',()=>{
  const view=capture(),path=customFaceCurves[0]
  const guide=contourGuide(view,path,vertices)
  assert.equal(guide.confidence,0)
  assert.deepEqual(guide.points.map(p=>p.map(Math.round)),[[384,512],[640,512],[512,256]])
  view.curves=[guide]
  const pins=new Map([[0,[-1,-1,0]],[1,[1,-1,0]]])
  assert.equal(hasHeadMatches(pins,[view],customFaceCurves),false)
  const changed=moveCurve(view,guide,1,[634,521],1)
  changed.confidence=.8
  view.curves[0]=changed
  assert.equal(hasHeadMatches(pins,[view],customFaceCurves),true)
  view.alignCurves=false
  assert.equal(hasHeadMatches(pins,[view],customFaceCurves),false)
  placeMark(view,'face',2,[513,257])
  placeMark(view,'face',2,[512,256])
  assert.equal(view.landmarks.length,1)
  assert.equal(hasHeadMatches(pins,[view],customFaceCurves),true)
  const target={variant:'head',matrix:new Matrix4()}
  const saved=JSON.parse(JSON.stringify(saveViews({target,pins,viewports:[view],cameraWeight:.8},true)))
  assert.equal(saved.cameraWeight,.8)
  const matrix=new Matrix4().makeRotationY(Math.PI/3).scale(new Vector3(2,2,2)).setPosition(3,4,5)
  const next={...target,matrix},[other]=loadViews(saved,next)
  assert.deepEqual(other.curves,[changed])
  assert.equal(other.width,1024)
  assert.equal(other.height,768)
  assert.equal(other.alignCurves,false)
  assert.equal(packViews([other],true).curveRays,0)
  const pairs=viewPins(saved,next,customKeypoints)
  for(const [i,point] of pairs){
    const px=projectScanPoint(other,point).position
    assert.ok(px.every((x,k)=>Math.abs(x-guide.points[i][k])<1e-6))
  }
  assert.deepEqual(viewPins(saved,target,customKeypoints),pins)
  saved.keypoints.push(saved.keypoints[0])
  assert.throws(()=>viewPins(saved,target,customKeypoints))
  saved.viewports[0].curves[0].points[0][1]=-1
  assert.throws(()=>loadViews(saved,target),/outside/)
  assert.throws(()=>contourGuide(view,path,vertices.map(x=>20*x)),/Frame/)
})
test('two 3D points and one camera hit register a head, missed rays cannot commit an alignment',()=>{
  const v=capture()
  placeMark(v,'face',2,[512,256])
  const options={variant:'head',autoSolve:false,align:true,lockScale:true,fitRotation:false,refine:false,
    viewports:[v],keypoints:[{index:0,position:[-1,-1,0]},{index:1,position:[1,-1,0]}],settings:{iterations:0}}
  const source=vertices.map(x=>x*2)
  const cfg=prepareFit(model,source,triangles,options)
  assert.deepEqual(cfg.headAlignment,{lockScale:true,fitRotation:false})
  const fit=()=>scanCamera(model,cfg.views,()=>({positions:vertices})).align(cfg.keypoints,cfg.target,cfg.headAlignment)
  const hit=fit()
  assert.equal(hit.rayHits,1)
  assert.equal(hit.alignmentPins,3)
  assert.equal(hit.scale,1)
  placeMark(v,'face',2,[0,0])
  cfg.views=packViews([v],true)
  assert.throws(fit,/non-collinear/)
  assert.deepEqual(source,vertices.map(x=>x*2))
})
test('an oblique head can keep physical size or orientation independently',()=>{
  const cam=scanCamera(model,packViews([]),()=>({positions:vertices}))
  const pins=Float32Array.of(0,2,-2,0, 1,2,2,0, 2,-2,0,0)
  const free=cam.align(pins)
  assert.equal(free.scale,2)
  assert.ok(Math.abs(free.gui[448]-Math.PI/2)<1e-5)
  const fixed=cam.align(pins,null,{lockScale:true})
  assert.equal(fixed.scale,1)
  assert.equal(fixed.gui[448],free.gui[448])
  const upright=cam.align(pins,null,{fitRotation:false})
  assert.equal(upright.scale,2)
  assert.ok(upright.gui.slice(447,450).every(x=>x===0))
})

test('partial scan protection rejects sideways pulls toward a cut edge and back-facing matches',async()=>{
  const {supportedSurface}=await import('../../../src/conform/custom/partial.js')
  const n=[0,0,1],normal=new Vector3(...n)
  const hit={normal,point:new Vector3(0,0,0)}
  assert.equal(supportedSurface([0,0,3],0,n,hit),true)
  assert.equal(supportedSurface([0,0,0],0,n,hit),true)
  assert.equal(supportedSurface([8,0,1],0,n,hit),false)
  assert.equal(supportedSurface([0,0,3],0,[0,0,-1],hit),false)
  const options={variant:'head',autoSolve:false,aligned:true,settings:{iterations:0}}
  assert.equal(prepareFit(model,vertices,triangles,options).partialHead,false)
  assert.equal(prepareFit(model,vertices,triangles,{...options,partialHead:true}).partialHead,true)
})

test('review contours survive reload without steering registration or fitting',async()=>{
  const {reviewContours}=await import('../../../src/conform/scan-constraints.js')
  const {cameraSummary}=await import('../../../src/conform/viewpoints.js')
  const v=capture(),path=customFaceCurves[0],target={variant:'head',matrix:new Matrix4()}
  const guide={...contourGuide(v,path,vertices),reviewOnly:true}
  v.curves=[guide]
  assert.deepEqual(reviewContours([v],customFaceCurves,vertices),[])
  guide.confidence=1
  const views=loadViews(JSON.stringify(saveViews({target,viewports:[v]})),target)
  assert.equal(cameraSummary(views).all,0)
  assert.equal(hasHeadMatches(new Map(),views,customFaceCurves),false)
  assert.equal(packViews(views,true).values.length,0)
  const check=positions=>reviewContours(views,customFaceCurves,positions)[0].rmsPixels
  assert.equal(check(vertices),0)
  // An additional sample on the same straight segment has zero gap.
  views[0].curves[0].points.splice(1,0,[512,512])
  assert.equal(check(vertices),0)
  assert.ok(check(vertices.map((n,i)=>i%3?n:n+.1))>1)
  assert.equal(check(vertices.map(n=>10*n)),null)
})
