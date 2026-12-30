import test from 'node:test'
import assert from 'node:assert/strict'
import {MeshStandardMaterial} from 'three'
import {project} from '../../src/app/models.js'
import {normalizeProject,projectFiles} from '../../src/app/storage.js'
import {restoreTab} from '../../src/app/reset.js'
import {transferPlan} from '../../src/character/texture-transfer.js'
import {linearPng} from '../../src/platform/linear-png.js'
import {faceChromaSlot,faceChromaPass,packFaceChroma,validateFaceChromaPNG} from '../../src/skin/face-chroma.js'
import {createOverrides,paintSlots,textureSlots} from '../../src/studio/overrides.js'

const chroma={id:'3'.repeat(64),name:'synthetic.png',width:32,height:32}
const descriptor=(meta=chroma)=>({[faceChromaSlot]:meta})
const rgb=(r=191,g=72,b=121)=>{
  const pixels=new Uint8Array(32*32*3)
  for(let i=0;i<pixels.length;i+=3)pixels.set([r,g,b],i)
  return linearPng(pixels,32,32,3)
}

test('face chroma round-trips and resets independently of the standard maps on both chart versions',async()=>{
  assert.ok(paintSlots.includes(faceChromaSlot))
  assert.ok(!textureSlots.includes(faceChromaSlot))
  const untouched=normalizeProject(project('neutral'))
  assert.ok(!('mapFaceChromaStrength' in untouched.look))
  assert.ok(!('mapFaceChroma' in untouched.attachments))
  for(const meta of [chroma,{...chroma,chart:'petite-v1'}]){
    const source=structuredClone(untouched)
    Object.assign(source.look,{mapFaceChromaStrength:78,mapFaceStrength:29,mapFaceScatter:64,textureOverrides:false})
    Object.assign(source.attachments,descriptor(meta))
    const data=await projectFiles(source)
    const saved=normalizeProject(JSON.parse(new TextDecoder().decode(data['project.json'])))
    assert.deepEqual(saved.attachments,source.attachments)
    assert.equal(saved.look.mapFaceChromaStrength,78)
    assert.equal(saved.look.mapFaceStrength,29)
    assert.equal(saved.look.mapFaceScatter,64)
    assert.equal(saved.look.textureOverrides,false)
    const draft=structuredClone(saved)
    draft.look.mapFaceChromaStrength=900
    assert.equal(normalizeProject(draft).look.mapFaceChromaStrength,100)
    draft.look.mapFaceChromaStrength=-1
    assert.equal(normalizeProject(draft).look.mapFaceChromaStrength,0)
    delete draft.attachments.mapFaceChroma
    restoreTab(draft,saved,'Style','Textures')
    assert.deepEqual(draft.attachments,saved.attachments)
    assert.equal(draft.look.mapFaceChromaStrength,78)
    restoreTab(draft,untouched,'Style','Textures')
    assert.ok(!draft.attachments.mapFaceChroma)
    assert.ok(!('mapFaceChromaStrength' in draft.look))
  }
})

test('invalid chroma formats cannot bypass the size, chart or confidence contract',()=>{
  const state=project('neutral')
  for(const patch of [{width:64},{width:16,height:16},{width:4096,height:4096},{chart:'other'}]){
    state.attachments=descriptor({...chroma,...patch})
    assert.throws(()=>normalizeProject(state),/face chroma/)
  }
  validateFaceChromaPNG(rgb())
  for(const bad of [new Uint8Array(),Uint8Array.of(0xff,0xd8,0xff),linearPng(new Uint8Array(1024),32,32)])
    assert.throws(()=>validateFaceChromaPNG(bad),/PNG/)
  assert.throws(()=>packFaceChroma(Uint8Array.of(128,128,0,244)),/opaque/)
})

test('signed packing applies confidence once with an exact fractional remainder',()=>{
  const raw=[]
  for(let c=0;c<=255;c++)for(const w of [0,1,3,47,128,254,255])raw.push(c,255-c,w,255)
  const packed=packFaceChroma(Uint8Array.from(raw))
  for(let i=0;i<raw.length;i+=4)for(let j=0;j<2;j++){
    const k=i+j
    assert.equal((packed[k]-128)*255+packed[k+2]-128,Math.max(-127,raw[k]-128)*raw[i+2]||0)
  }
  assert.equal(packFaceChroma(Uint8Array.of(1,255,0,255,128,128,255,255)),null)
})

test('chart transfer weights colors before interpolation and keeps empty islands neutral',()=>{
  const square={indices:[0,1,2,2,1,3],uv:[0,0,1,0,0,1,1,1]}
  const plan=transferPlan(square,square,1,0)
  const data=Uint8Array.of(184,58,255,255, 255,255,0,255, 1,1,0,255, 1,255,0,255)
  const options={data,size:2,channels:4,chroma:true}
  assert.deepEqual([...plan(options).data],[184,58,64,255])
  assert.deepEqual([...plan({...options,data:new Uint8Array(16)}).data],[128,128,0,255])
  const triangle={indices:[0,1,2],uv:square.uv}
  const tile=transferPlan(triangle,triangle,2,0)(options)
  assert.deepEqual([...tile.data.slice(4,8)],[128,128,0,255])
  assert.throws(()=>plan({...options,collar:true}),/pixels/)
  assert.throws(()=>plan({...options,normal:true}),/pixels/)
})

test('chroma is compiled out for an empty or disabled layer without changing unrelated defines',()=>{
  const m=new MeshStandardMaterial()
  m.defines.FACE_SCATTER_MAP=1
  const initial=m.version
  for(const x of [undefined,null,0,NaN])faceChromaPass(m,x)
  assert.equal(m.version,initial)
  for(const x of [.1,1,.35])faceChromaPass(m,x)
  assert.equal(m.version,initial+1)
  assert.equal(m.defines.FACE_CHROMA_MAP,1)
  faceChromaPass(m,0)
  assert.equal(m.version,initial+2)
  assert.equal(m.defines.FACE_CHROMA_MAP,undefined)
  assert.equal(m.defines.FACE_SCATTER_MAP,1)
  m.dispose()
})

test('the private array is reused, opt-out restores welded rendering, and failed replacements are atomic',async t=>{
  const original={document:globalThis.document,createImageBitmap:globalThis.createImageBitmap}
  t.after(()=>{
    for(const [k,v] of Object.entries(original))if(v===undefined)delete globalThis[k]
    else globalThis[k]=v
  })
  let alpha=255,confidence=121
  globalThis.createImageBitmap=async()=>({width:32,height:32,close(){}})
  globalThis.document={createElement:()=>({getContext:()=>({
    clearRect(){},drawImage(){},fillRect(){},
    getImageData(x,y,w,h){
      const data=new Uint8ClampedArray(w*h*4)
      for(let i=0;i<data.length;i+=4)data.set([191,72,confidence,alpha],i)
      return {data}
    }
  })})}
  const surface=createOverrides(false),u=surface.uniforms
  const look={shade:'studio',textureOverrides:false,mapFaceStrength:0,mapFaceDetail:90,mapFaceScatter:91}
  const load=meta=>surface.restore(descriptor(meta),()=>rgb(),32)
  await load(chroma)
  surface.update(look)
  assert.ok(surface.enabled)
  assert.deepEqual(u.customFaceChroma.value.toArray(),[0,1])
  const texture=u.customLayers.value
  assert.equal(texture.isDataArrayTexture,true)
  assert.equal(texture.flipY,false)
  assert.equal(texture.image.depth,1)
  assert.equal(u.customBlend.value,0)
  assert.equal(u.customFaceDetail.value,0)
  assert.equal(u.customFaceScatter.value,0)
  assert.deepEqual(u.customFace.value.toArray(),[0,0,0,0])
  surface.update({...look,mapFaceChromaStrength:25,textureOverrides:true,mapFaceStrength:100})
  assert.equal(u.customFaceChroma.value.y,.25)
  assert.equal(u.customFaceDetail.value,0)
  for(const off of [{shade:'clay'},{mapFaceChromaStrength:0}]){
    surface.update({...look,...off})
    assert.equal(surface.enabled,false)
    assert.equal(u.customFaceChroma.value.y,0)
    assert.equal(u.customLayers.value,texture)
  }
  await surface.restore(descriptor(),()=>assert.fail('redecoded unchanged image'),32)
  await assert.rejects(load({...chroma,chart:'petite-v1'}),/matching/)
  await assert.rejects(load({...chroma,width:64,height:64}),/dimensions/)
  alpha=72
  await assert.rejects(load({...chroma,id:'4'.repeat(64)}),/opaque/)
  assert.equal(surface.pending,false)
  assert.equal(u.customLayers.value,texture)
  alpha=255;confidence=0
  await load({...chroma,id:'5'.repeat(64)})
  surface.update(look)
  assert.equal(surface.enabled,false)
  assert.equal(u.customLayers.value,null)
  confidence=128
  await surface.restore({...descriptor(),mapChestNormal:{id:'other'},posedRaiseColor:{id:'chart'}},()=>rgb(),32)
  surface.update(look)
  assert.equal(u.customLayers.value.image.depth,3)
  assert.deepEqual(u.customChest.value.toArray(),[-1,0,-1])
  assert.deepEqual(u.customFaceChroma.value.toArray(),[1,1])
  assert.equal(u.customBlend.value,0)
  await surface.restore({},()=>assert.fail('asset load while clearing'))
  surface.update(look)
  assert.equal(surface.enabled,false)
  assert.equal(u.customLayers.value,null)
  surface.dispose()
})
