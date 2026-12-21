import test from 'node:test'
import assert from 'node:assert/strict'
import {project} from '../src/app/models.js'
import {normalizeProject} from '../src/app/storage.js'
import {restoreTab} from '../src/app/reset.js'
import {createOverrides,legacyTextureSlots,textureSlots} from '../src/studio/overrides.js'
import {posedMaps} from '../src/studio/posed-maps.js'
import {posedActions,posedSlots,normalizePosed,validatePoseCharts} from '../src/skin/posed-settings.js'

const look={faceFidelity:true,posedMaps:true,shade:'studio'}
const pose={left:{raise:.75,smile:.5,combined:.25},right:{raise:0,smile:1,combined:.5}}
const square=width=>({width,height:width})

test('project-only frontal charts are independent of body tiles, reset with style and never enable retired attachments',()=>{
  const original=project('neutral')
  assert.ok(posedSlots.every(slot=>!textureSlots.includes(slot)&&!legacyTextureSlots.includes(slot)))
  for(const [i,slot] of [...posedSlots,...legacyTextureSlots].entries()){
    original.attachments[slot]={id:(i+1).toString(16).padStart(64,'0'),name:slot+'.png',...square(128)}
  }
  Object.assign(original.look,look,{posedRaiseColorDelta:true,posedSmileNormalDelta:true,
    posedCombinedStrength:32,posedOpenEnabled:false,posedSquintDirectX:true,posedPurseMaskInverted:true})
  const saved=normalizeProject(JSON.parse(JSON.stringify(original)))
  assert.deepEqual(saved.attachments,original.attachments)
  assert.deepEqual(normalizePosed(saved.look),normalizePosed(original.look))
  const draft=structuredClone(saved)
  delete draft.attachments.posedRaiseColor
  draft.look.posedCombinedStrength=80
  restoreTab(draft,saved,'Style','Skin')
  assert.deepEqual(draft.attachments,saved.attachments)
  assert.equal(draft.look.posedCombinedStrength,32)
})

test('reject non-square, mismatched and oversized maps within an action and bound untrusted settings',()=>{
  const a={posedRaiseColor:square(64)}
  validatePoseCharts({...a,posedRaiseMask:square(64),posedSmileNormal:square(32)})
  for(const bad of [square(1025),square(16),square(32.5),{width:32,height:64}]){
    assert.throws(()=>validatePoseCharts({posedRaiseColor:bad}),/square/)
  }
  assert.throws(()=>validatePoseCharts({...a,posedRaiseNormal:square(128)}),/matching sizes/)
  const result=normalizePosed({posedMaps:'true',posedRaiseStrength:-5,posedSmileStrength:Infinity,posedRaiseDirectX:1})
  assert.equal(result.posedMaps,false)
  assert.equal(result.posedRaiseStrength,0)
  assert.equal(result.posedSmileStrength,100)
  assert.equal(result.posedRaiseDirectX,false)
})

test('side weights, channel mode, strength and vertical convention refresh independently per figure',()=>{
  const a=posedMaps(),b=posedMaps(),u=a.uniforms
  a.use({posedRaiseColor:0,posedRaiseMask:1,posedSmileNormal:2,posedCombinedMask:3})
  const selected={...look,posedRaiseStrength:50,posedRaiseColorDelta:true,posedRaiseMaskInverted:true,
    posedSmileDirectX:true,posedSmileNormalDelta:true}
  a.update(selected,pose)
  assert.equal(u.poseCount.value,3)
  assert.equal(b.uniforms.poseCount.value,0)
  assert.deepEqual(u.poseLayers.value[0].toArray(),[0,-1,1,1])
  assert.deepEqual(u.poseBlend.value[0].toArray(),[.375,0,1,1])
  assert.deepEqual(u.poseLayers.value[1].toArray(),[-1,2,-1,0])
  assert.deepEqual(u.poseBlend.value[1].toArray(),[.5,1,0,-2])
  assert.deepEqual(u.poseBlend.value[2].toArray(),[.25,.5,posedActions.indexOf('combined'),1])
  a.update({...look,posedRaiseEnabled:false,skinMotionProcedural:false},pose)
  assert.equal(u.poseCount.value,1)
  assert.deepEqual(u.poseBlend.value[0].toArray(),[.5,1,0,1])
  a.update({...look,skinMotionColor:0},pose)
  assert.equal(u.poseCount.value,2)
  assert.deepEqual(u.poseLayers.value[0].toArray(),[-1,2,-1,0])
  a.update({...look,skinMotionRelief:0,skinMotionProcedural:false},pose)
  assert.equal(u.poseCount.value,1)
  assert.deepEqual(u.poseLayers.value[0].toArray(),[0,-1,1,0])
  for(const option of [{faceFidelity:false},{posedMaps:false},{skinMotion:false}]){
    a.update({...look,...option},pose)
    assert.equal(u.poseCount.value,0)
    assert.equal(a.active,false)
  }
  a.update(selected,{left:{raise:NaN},right:{raise:Infinity}})
  assert.equal(u.poseCount.value,0)
  a.update(selected,pose)
  assert.equal(u.poseCount.value,3)
  a.update(selected,null)
  assert.equal(u.poseCount.value,0)
})

// Synthetic image decoder and canvas. Record the requested slices without
// requiring a browser, a project database or any image assets.
function fakeImages(t){
  const previous={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap}
  const drawn=[],closed=[]
  globalThis.document={createElement:()=>({getContext:()=>({
    clearRect(){},fillRect(){},drawImage(image,...args){drawn.push(args)},
    getImageData(x,y,w,h){return {data:new Uint8Array(w*h*4)}}
  })})}
  globalThis.createImageBitmap=async blob=>{
    const bytes=new Uint8Array(await blob.arrayBuffer())
    return {...square(bytes[8]),close(){closed.push(bytes[8])}}
  }
  t.after(()=>{
    for(const [name,value] of Object.entries(previous)){
      if(value===undefined)delete globalThis[name]
      else globalThis[name]=value
    }
  })
  return {drawn,closed,bytes:n=>Uint8Array.of(137,80,78,71,13,10,26,10,n)}
}

test('a failed or superseded restore preserves the last complete selection and releases decoded images',async t=>{
  const {bytes,closed}=fakeImages(t)
  const surface=createOverrides(),u=surface.uniforms
  const restore=(attachments,get)=>surface.restore(attachments,get,128)
  const first={posedRaiseColor:{id:'red'}}
  await restore(first,()=>bytes(32))
  surface.update({...look,textureOverrides:true})
  assert.equal(surface.enabled,false)
  const original=u.customLayers.value
  let resolve
  const earlier=restore({posedSmileNormal:{id:'blue'}},()=>new Promise(done=>resolve=done))
  assert.equal(surface.pending,true)
  await restore(first,()=>assert.fail('Already current'))
  resolve(bytes(64))
  await earlier
  assert.equal(surface.pending,false)
  assert.equal(u.customLayers.value,original)
  await assert.rejects(restore({...first,posedRaiseMask:{id:'mask'}},id=>bytes(id==='red'?32:64)),/matching sizes/)
  assert.equal(surface.pending,false)
  assert.equal(u.customLayers.value,original)
  assert.deepEqual(closed,[32,32,64])
  await assert.rejects(restore({posedSmileColor:{id:'green',...square(64)}},()=>bytes(32)),/saved dimensions/)
  assert.equal(u.customLayers.value,original)
  surface.posed.update(look,pose)
  assert.equal(u.poseCount.value,1)
  await restore({...first,posedRaiseMask:{id:'mask'}},()=>bytes(32))
  assert.notEqual(u.customLayers.value,original)
  const interrupted=restore(first,()=>new Promise(done=>resolve=done))
  surface.dispose()
  resolve(bytes(32))
  await interrupted
  assert.equal(u.customLayers.value,null)
  assert.equal(u.poseCount.value,0)
  assert.equal(surface.pending,false)
})

test('small pose charts share a slice without altering body material indices',async t=>{
  const {drawn,bytes}=fakeImages(t)
  const surface=createOverrides(),u=surface.uniforms
  await surface.restore({mapChestNormal:{id:'big'},posedRaiseColor:{id:'color'},
    posedRaiseNormal:{id:'normal'},posedRaiseMask:{id:'mask'}},id=>bytes(id==='big'?128:64))
  surface.posed.update(look,pose)
  assert.equal(u.customLayers.value.image.depth,2)
  assert.equal(u.customChest.value.y,0)
  assert.equal(u.poseGrid.value,2)
  assert.deepEqual(u.poseLayers.value[0].toArray(),[4,5,6,0])
  assert.deepEqual(drawn,[[0,0,128,128],[0,0,64,64],[64,0,64,64],[0,64,64,64]])
  surface.dispose()
})
