import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,BoxGeometry,Group,Mesh,Scene,Vector3} from 'three'
import {captureBranch,reviewFrame,reviewLook} from '../../src/automation/review-capture.js'
import {reviewFrames,reviewCameras,reviewBounds} from '../../src/automation/review-render.js'

import {checkOutfit,checkDrape,reviewOutfit} from '../../src/automation/review-outfit.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {templateOptions} from '../clothing/project-geometry-fixture.mjs'
import {restFit,samePose} from '../../src/clothing/rest-fit.js'
import {createLoose} from '../../src/clothing/loose.js'
import {packDrape} from '../../src/clothing/drape.js'
import {createPoser} from '../../src/posing/index.js'
import {templates,templateRotations} from '../../src/posing/templates.js'
import {bindApparel} from '../../src/wizard/apparel-binding.js'

const options={signal:new AbortController().signal,guard(){}}
test('branch looks remove outfit and headwear without changing the saved hair or clothing',()=>{
  const look={shade:'wire',clothing:true,head:'scarf',hair:'studio',groom:{cut:'cascade'},hairCover:{},meshTop:true,
    meshShorts:true,closedFootwear:true,stockings:99,skirt:true}
  const original=structuredClone(look)
  for(const branch of ['head','body','hair']){
    const result=reviewLook(look,branch)
    assert.equal(result.hair,branch==='hair'?'studio':'none')
    assert.equal(result.showHair,branch==='hair')
    assert.equal(result.head,'none')
    assert.equal(result.shade,'studio')
    assert.equal(result.hairCover,null)
    for(const key of ['clothing','skirt','meshTop','meshShorts','closedFootwear'])assert.equal(result[key],false)
    assert.equal(result.stockings,0)
    if(result.groom)result.groom.cut='changed'
  }
  assert.deepEqual(look,original)
})

test('orthographic T views preserve reach, height and strict left orientation at one scale',()=>{
  const min=new Vector3(-1,0,-.1),max=new Vector3(1,1.7,.2)
  const [front,side]=reviewCameras(new Box3(min,max))
  for(const camera of [front,side]){
    assert.ok(camera.isOrthographicCamera)
    for(const p of [min,max])assert.ok(p.clone().project(camera).toArray().every(v=>Math.abs(v)<.96))
  }
  assert.equal(front.top,side.top)
  assert.equal(min.clone().project(front).y,min.clone().project(side).y)
  assert.ok(max.clone().project(side).x<0)
  assert.ok(max.clone().project(front).x>0)
  assert.throws(()=>reviewCameras(new Box3()),/geometry/)
})

test('a failed side draw releases the private target and restores the live renderer',async()=>{
  const live={},mesh=new Mesh(new BoxGeometry())
  let current=live,disposed=false,count=0
  const renderer={getRenderTarget:()=>current,getActiveCubeFace:()=>2,getActiveMipmapLevel:()=>3,
    shadowMap:{enabled:false,needsUpdate:false},
    setRenderTarget(target,face,level){
      current=target
      if(target!==live)target.addEventListener('dispose',()=>disposed=true)
      else assert.deepEqual([face,level],[2,3])
    },
    clear(){},readRenderTargetPixels(t,x,y,w,h,bytes){bytes[4]=1},
    render(){if(++count===2)throw Error('side failed')}
  }
  await assert.rejects(reviewFrames(renderer,new Scene(),{mesh},'body',null,{}),/side failed/)
  assert.equal(current,live)
  assert.deepEqual(renderer.shadowMap,{enabled:false,needsUpdate:false})
  assert.ok(disposed)
})

test('unsafe states never fall back to a dressed or animated body comparison',async()=>{
  const ctx={s:{pose:'squat',look:{clothing:false}},stage:{model:{}},model:{},undo:[{id:1}]}
  const before=structuredClone(ctx)
  await assert.rejects(captureBranch({...ctx,motion:{active:true}},'body',options),/playback/)
  await assert.rejects(captureBranch({...ctx,drawnDentalPose:'smile'},'head',options),/dental/)
  await assert.rejects(captureBranch({...ctx,model:{head:{inspectTeeth:true}}},'body',options),/dental/)
  await assert.rejects(captureBranch({...ctx,s:{pose:'relaxed',angles:{upperarm_l:[0,-75,0]}}},
    'body',{...options,bodyReview:true}),/replaces your custom stance/)
  await assert.rejects(captureBranch(ctx,'body',options),/Creator/)
  await assert.rejects(captureBranch(ctx,'clothing',options),/outfit/)
  assert.deepEqual(ctx,before)
})

test('Chrome renders the standard opaque fitting set on a synthetic shape',{skip:!process.env.WIZARD_BROWSER},async t=>{
  const {build}=await import('esbuild')
  const {chromium}=await import('playwright-core')
  const bundle=await build({stdin:{contents:`
    export * from './src/automation/review-render.js'
    export {createSurface,studioLook} from './src/studio/fabric.js'
    export {makeLight} from './src/studio/rig-light.js'
    export * as T from 'three'
  `,resolveDir:process.cwd()},bundle:true,write:false,format:'esm'})
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  t.after(()=>browser.close())
  const page=await browser.newPage()
  const errors=[]
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.route('**/*',route=>route.fulfill(route.request().url().endsWith('render.js')?
    {body:bundle.outputFiles[0].text,contentType:'text/javascript'}:{body:'<title>Review</title>',contentType:'text/html'}))
  await page.goto('https://editor.test/')
  const values=await page.evaluate(async()=>{
    const {T,createSurface,studioLook,makeLight,reviewFrames}=await import('/render.js')
    const renderer=new T.WebGLRenderer(),scene=new T.Scene(),light=makeLight(scene)
    light.setMood('daylight')
    const geometry=new T.BoxGeometry(.24,1.7,.14).translate(0,.85,0)
    const {array:anchor,count}=geometry.attributes.position
    window.fetch=async url=>new Response(new Uint8Array(url.endsWith('micro-normal.bin')?4194304:count*2).fill(128))
    const surface=await createSurface({engine:'momentum',anchor,regions:{arms:[],shirt:[]}},{studio:true})
    surface.update(studioLook)
    Object.assign(surface.material.defines,{STUDIO_PREVIEW:1,REVIEW_FITTING_SET:1})
    surface.uniforms.baseTint.value.set('#555866')
    for(const [key,attr] of Object.entries(surface.attributes))geometry.setAttribute(key,attr)
    const mesh=new T.Mesh(geometry,surface.material)
    scene.add(mesh)
    const {front,side}=await reviewFrames(renderer,scene,{mesh},'body',null,{})
    const image=await createImageBitmap(front)
    const canvas=new OffscreenCanvas(image.width,image.height),ctx=canvas.getContext('2d')
    ctx.drawImage(image,0,0)
    const sample=y=>ctx.getImageData(512,Math.round(576-(y-.85)*1152/(1.7*1.08)),1,1).data[0]
    return {width:image.width,height:image.height,paired:side.size>0,top:sample(1.23),waist:sample(1.05),shorts:sample(.86),leg:sample(.55)}
  })
  assert.deepEqual(errors,[])
  assert.deepEqual([values.width,values.height,values.paired],[1024,1152,true])
  assert.ok(values.top+35<values.waist&&values.shorts+35<values.leg,JSON.stringify(values))
})

test('dressed review keeps apparel and illustration settings, overriding diagnostic modes and lamp gains',()=>{
  const source={clothing:true,shade:'wire',outer:'warmup',head:'scarf',hair:'studio',groom:{wind:5},
    renderStyle:'anime',animeFace:true,lightAngle:90,keyPower:10,exposure:3,
    pipelineSettings:{anime:{ink:20,azimuth:90},realistic:{key:30,portrait:true,reflections:80}}}
  const look=reviewLook(source,'clothing')
  assert.deepEqual(look,{...source,shade:'studio',light:'daylight',lightAngle:0,keyPower:100,exposure:0,
    keyElevation:undefined,groom:{wind:0},pipelineSettings:{anime:{ink:20},realistic:{reflections:80}}})
  assert.equal(source.groom.wind,5)
  assert.equal(source.pipelineSettings.anime.azimuth,90)
  assert.throws(()=>checkOutfit({s:{look:{clothing:true},wardrobe:{items:[{visible:false}]}}}),/Show the outfit/)
  assert.throws(()=>checkOutfit({s:{look},clothing:{baking:'id'}}),/bake/)
  assert.throws(()=>checkOutfit({s:{look:{clothing:false},wardrobe:{items:[]}}}),/Show the outfit/)
  assert.doesNotThrow(()=>checkOutfit({s:{look:{clothing:true},engine:'epic',wardrobe:{items:[]}}}))
})

test('private clothing stack rebuilds a synthetic head accessory on the review pose',t=>{
  const item=createGarment('projectProp',templateOptions('projectProp'))
  const s={look:{clothing:true},engine:'epic',wardrobe:{items:[item]}}
  const before=structuredClone(s)
  const root={engine:s.engine,triangles:new Uint32Array([0,1,2]),jointNames:['upperarm_l','hand_l','head']}
  const positions=new Float32Array([0,0,0,1,0,0,0,1,0])
  const model={positions,restPositions:positions,stature:170,joints:new Float32Array([.2,1.4,0,.8,1.4,0,0,1.57,0]),
    rotations:new Float32Array([0,0,0,1,0,0,0,1,0,0,0,1])}
  const group=new Group(),instances=[]
  t.after(()=>instances.forEach(layer=>layer.dispose()))
  reviewOutfit({s,runtime:{root},model},{group,update(frame){assert.equal(frame,model)}},model,s.look,instances)
  assert.equal(instances.length,1)
  assert.ok(reviewBounds({group},'clothing').max.y>1.57)
  assert.deepEqual(s,before)
})

// A triangle collider with synthetic joints for every pose template and
// enough identity quaternions for the editor's corrective channels.
function correctedT(head=[0,0,-2]){
  const jointNames=[...new Set(Object.values(templates).flatMap(t=>Object.keys(templateRotations(t))))]
  while(jointNames.length<342)jointNames.push('fixture_'+jointNames.length)
  const positions=new Float32Array([-1,0,0,1,0,0,0,2,0])
  const rotations=Float32Array.from({length:342*4},(_,i)=>Number(i%4===3))
  const body={engine:'epic',jointNames,jointRotation:rotations,jointBase:new Float32Array(342*3),
    parents:new Int16Array(342).fill(-1),anchor:positions,triangles:new Uint32Array([0,1,2]),
    offsets:[0,1,2,3],jointIds:[0,0,0],weights:[1,1,1]}
  const s={engine:'epic',pose:'t',amount:100,angles:{upperarm_l:[0,1,0],neck_01:[0,0,1],head},
    reference:true,look:{clothing:true},wardrobe:{items:[]}}
  const rest={positions,joints:body.jointBase,rotations}
  const posed=createPoser(body)(rest,'t',{reference:s.reference,angles:s.angles,captureLocal:true})
  // Interpolate the waist at 1.0455 m on the two-metre triangle.
  const tapes={waist:{cm:70,samples:[[0,1,2,.238625,.238625,.52275]]}}
  const model={...posed,rest,tapes,restPositions:positions,digits:{left:{grip:20}},normals:positions.slice()}
  return {body,s,model,runtime:{root:body}}
}

test('corrected T keeps exact detached rotations through a sewn bake, capture and approval',async t=>{
  const ctx=correctedT(),{body,s,model}=ctx
  const item=createGarment('shirt')
  s.wardrobe.items.push(item)
  const instance=createLoose(body,item,model)
  const layers=[]
  t.after(()=>{instance.dispose();for(const layer of layers)layer.dispose()})
  instance.update(model,item,0)
  const bake=instance.bakeInput()
  item.drape=packDrape(bake,Array.from(bake.base,v=>v+.001))
  instance.update(model,item,0)
  ctx.clothing={instances:()=>[{item,instance}],baked:(id,{currentPose})=>
    id===item.id&&currentPose&&instance.baked&&samePose(instance.rest.snapshot().pose,item.drape.rotations)}
  const before=structuredClone({s,model})
  for(const branch of ['body','head','hair','clothing']){
    const frame=reviewFrame(ctx,branch)
    assert.equal(frame.poseEuler[3*body.jointNames.indexOf('neck_01')+2],Math.PI/180)
    for(const key of ['positions','normals','joints','rotations','poseEuler','skinMatrices','localTRS','digits']){
      assert.notEqual(frame[key],model[key])
      assert.deepEqual(frame[key],model[key])
    }
    if(branch==='clothing')reviewOutfit(ctx,{group:new Group(),update(){}},frame,s.look,layers)
  }
  assert.ok(layers[0].baked)
  assert.deepEqual(layers[0].cloth.positions,instance.cloth.positions)
  const nodes={previews:{outputs:{}},clothing:{id:'clothing'}}
  await bindApparel(ctx,nodes,{nodeId:'clothing',type:'approve'})
  assert.deepEqual({s,model},before)
  item.drape.rotations[0]+=.01
  assert.throws(()=>reviewOutfit(ctx,{group:new Group(),update(){}},reviewFrame(ctx,'clothing'),s.look,layers),/rebake/)
  await assert.rejects(bindApparel(ctx,nodes,{nodeId:'clothing',type:'approve'}),/Bake/)
})

test('a turned head on a full T cannot turn the front portrait into a profile',()=>{
  const ctx=correctedT([0,90,-2])
  const index=3*ctx.body.jointNames.indexOf('head')
  assert.equal(ctx.model.poseEuler[index+1],Math.PI/2)
  for(const branch of ['body','clothing','head','hair']){
    const frame=reviewFrame(ctx,branch)
    assert.equal(frame.poseEuler[index+1],0)
    assert.equal(frame.poseEuler[index+2],['head','hair'].includes(branch)?-2*Math.PI/180:0)
  }
})

test('other stances return to neutral T while portraits retain only local neck and head pitch',()=>{
  const ctx=correctedT(),{s,model,body}=ctx
  s.angles.head=[3,4,-2]
  s.angles.neck_02=[1,2,3]
  const angles=(frame,name)=>{
    const i=3*body.jointNames.indexOf(name)
    return Array.from(frame.poseEuler.slice(i,i+3),v=>Math.round(v*180/Math.PI))
  }
  for(const override of [{pose:'squat'},{amount:99},{poseGround:.2},{translations:{root:[0,1,0]}},{poseOffsets:{}}]){
    const other={...ctx,s:{...s,...override}}
    const neutral=reviewFrame(other,'body')
    assert.deepEqual(angles(neutral,'head'),[0,0,0])
    assert.notDeepEqual(neutral.rotations,model.rotations)
    assert.equal(neutral.digits.left.grip,undefined)
    assert.deepEqual(reviewFrame(other,'clothing').rotations,neutral.rotations)
    for(const branch of ['head','hair']){
      const portrait=reviewFrame(other,branch)
      assert.deepEqual(angles(portrait,'upperarm_l'),angles(neutral,'upperarm_l'))
      for(const id of ['neck_01','neck_02','head'])
        assert.deepEqual(angles(portrait,id),[0,0,override.poseOffsets?0:s.angles[id][2]])
    }
  }
  assert.equal(model.digits.left.grip,20)
})

test('drape validation rejects stale fits and pose changes, accepting the saved T-pose record',()=>{
  const pose=new Float32Array([0,0,0,1])
  const item={name:'Jacket',drape:{key:'matching',rotations:pose.slice(),offsets:new Uint8Array(8)}}
  const layer={baked:true,rest:restFit()}
  layer.rest.choose(item.drape,'matching',pose,3)
  checkDrape(layer,item,{rotations:pose})
  item.drape.rotations[0]=.3
  assert.throws(()=>checkDrape(layer,item,{rotations:pose}),/T-pose.*rebake/)
  item.drape.rotations[0]=0
  layer.rest.choose(item.drape,'changed',pose,3)
  assert.throws(()=>checkDrape(layer,item,{rotations:pose}),/T-pose/)
})

test('long and wide grooms expand both portrait gates with margin in follower coordinates',()=>{
  const root=new Group(),mesh=new Mesh()
  root.add(mesh)
  root.position.y=1.5
  root.updateMatrixWorld()
  const out=new Float32Array([0,.3,0,-.2,-.87,-.45,.5,.15,.03])
  const bounds=reviewBounds({studio:{root,view:{mesh,fibers:{out}}}},'hair')
  assert.ok(bounds.max.y>1.79)
  const cameras=reviewCameras(bounds,{center:new Vector3(0,1.55,0),span:.51})
  assert.equal(cameras[0].top,cameras[1].top)
  for(const camera of cameras)for(const point of [bounds.min,bounds.max]){
    const {x,y}=point.clone().project(camera)
    assert.ok(Math.max(Math.abs(x),Math.abs(y))<.98)
  }
})
