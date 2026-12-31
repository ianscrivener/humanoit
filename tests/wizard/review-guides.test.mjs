import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,Group,Scene,Vector3} from 'three'
import {reviewGuides} from '../../src/automation/review-guides.js'
import {reviewCameras} from '../../src/automation/review-render.js'
import {stride} from '../../src/hair-studio/curves.js'

function fixture(){
  const look={hair:'studio',groom:{wind:0,strandOnly:true,lockGroups:[{name:'Fringe',guides:[0]}]}}
  const src=new Float32Array(stride)
  for(let i=0;i<stride;i+=3)src.set([0,1.61-i*.001,.01],i)
  function studio(shift){
    const out=src.slice()
    out[stride-3]+=shift
    return {root:new Group(),base:{src},styled:{out},assetId:'hair',view:{fibers:{out}},scalp:{project(){}}}
  }
  const scene=new Scene(),sample=studio(.002)
  scene.add(sample.root)
  const cameras=reviewCameras(new Box3(),{center:new Vector3(0,1.61,0),span:.2})
  const frame={joints:[0,1.6,0],rotations:[0,0,0,1]}
  const capture={studio:sample,look,frame,cameras,width:16,height:18,scene}
  const ctx={s:{pose:'relaxed',head:{},look:{...structuredClone(look),clothing:true},attachments:{groom:{id:'hair'}},
    wardrobe:{items:[{visible:true}]}},model:{...frame,joints:[0,1.55,0]},stage:{figure:{studio:studio(.012)}}}
  return {capture,ctx}
}

test('measure the isolated render and the loaded outfit independently before releasing the geometry',async()=>{
  const {capture,ctx}=fixture()
  const {revisions,images}=reviewGuides(capture,ctx)
  assert.deepEqual(images,{})
  capture.studio.styled.out.fill(NaN)
  ctx.stage.figure.studio.styled.out.fill(NaN)
  const {isolated,dressed}=await revisions
  assert.equal(isolated.context,'isolated')
  assert.equal(dressed.context,'dressed')
  assert.deepEqual(isolated.locks[0].tipDelta,[2,0,0])
  assert.deepEqual(dressed.locks[0].tipDelta,[12,0,0])
  assert.equal(isolated.revisions.head,dressed.revisions.head)
  assert.equal(isolated.revisions.groom,dressed.revisions.groom)
  assert.notEqual(isolated.revisions.pose,dressed.revisions.pose)
  assert.notEqual(isolated.cameras.front.cameraKey,isolated.cameras.profile.cameraKey)
  assert.ok(!dressed.cameras)
})

test('a hidden or changed editor groom cannot replace the isolated sample',async()=>{
  const {capture,ctx}=fixture()
  const live=ctx.stage.figure.studio
  live.root.visible=false
  const {dressed}=await reviewGuides(capture,ctx).revisions
  assert.ok(dressed.unavailable)
  assert.ok(!dressed.locks)
  live.root.visible=true
  live.assetId='other'
  assert.throws(()=>reviewGuides(capture,ctx),/changed/)
  ctx.s.look.clothing=false
  assert.equal((await reviewGuides(capture,ctx).revisions).dressed,undefined)
  ctx.s.look.groom.length=150
  assert.throws(()=>reviewGuides(capture,ctx),/changed/)
  capture.studio.styled=null
  assert.throws(()=>reviewGuides(capture,ctx),/settled/)
})

test('optional depth masks use the review cameras, then restore visibility',async()=>{
  const {capture,ctx}=fixture()
  const seen=[]
  capture.renderer={getRenderTarget(){},setRenderTarget(){},clear(){},
    render(scene,camera){
      assert.equal(scene,capture.scene)
      assert.equal(capture.studio.root.visible,false)
      seen.push(camera)
    },readRenderTargetPixels(t,x,y,w,h,bytes){bytes.fill(255)}}
  const {revisions,images}=reviewGuides(capture,ctx,true)
  const {isolated}=await revisions
  assert.deepEqual(seen,capture.cameras)
  assert.ok(capture.studio.root.visible)
  for(const name of ['front','profile']){
    assert.equal(images[name].mask.length,16*18)
    assert.ok(images[name].mask.some(Boolean))
    assert.ok(isolated.cameras[name].maskBounds)
  }
})
