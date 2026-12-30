import assert from 'node:assert/strict'
import test from 'node:test'
import {PerspectiveCamera} from 'three'
import {runEditorCommand} from '../../src/automation/editor.js'
import {versionOf} from '../../src/automation/outfit.js'
import {addGarment,createWardrobe} from '../../src/clothing/wardrobe.js'
import {createLoose} from '../../src/clothing/loose.js'
import {garmentUniforms} from '../../src/clothing/shader.js'

// A single triangular collider meets the shirt front but leaves the back
// clear. Pull one corner to produce both compression and elongation.
function fixture(t){
  const wardrobe=createWardrobe()
  const item=addGarment(wardrobe,'shirt')
  item.regions.front.material.opacity=.6
  const positions=new Float32Array([-1,0,.1,1,0,.1,0,2,.1])
  const body={triangles:new Uint32Array([0,1,2]),anchor:positions}
  // Interpolate the waist at 1.0455 m on the two-metre triangle.
  const tapes={waist:{cm:70,samples:[[0,1,2,.238625,.238625,.52275]]}}
  const frame={positions,restPositions:positions,rotations:[0,0,0,1],tapes}
  const instance=createLoose(body,item,frame)
  const p=instance.cloth.positions
  instance.pull(0,[p[0]+.015,p[1]+.022,p[2]])
  instance.update(frame,item,0)
  const mesh=instance.group.children[0]
  const modes=()=>mesh.material.map(mat=>[garmentUniforms(mat).g_diagnostic.value,mat.transparent,mat.depthWrite])
  const frames=[]
  const camera=new PerspectiveCamera(32,2,.01,10)
  const renderer={
    domElement:{},getSize:v=>v.set(800,400),getPixelRatio:()=>2,
    setDrawingBufferSize(width,height,ratio){
      this.size=[width,height,ratio]
      Object.assign(this.domElement,{width:width*ratio,height:height*ratio})
    }
  }
  const ctx={
    s:{engine:'epic',look:{backdrop:'#334455'},wardrobe},motion:{},
    clothing:{hasDraft:()=>false,restStatus:()=>'Waiting',instances:()=>[{item,instance}]},
    stage:{model:frame,camera,renderer,render(){frames.push(modes())}},
    view:{save:()=>camera.position.clone(),restore:v=>camera.position.copy(v),focus(){camera.position.x=1}}
  }
  const original=globalThis.document
  globalThis.document={
    querySelector:()=>null,
    createElement(){
      const data=new Uint8Array(4*64)
      const g={fillRect(){},drawImage(){if(instance.group.visible&&!ctx.obscured)data.fill(255)},getImageData:()=>({data})}
      return {getContext:()=>g,toDataURL(){if(ctx.fail)throw Error('encode failed');return 'data:image/png;base64,AA=='}}
    }
  }
  t.after(()=>{instance.dispose();globalThis.document=original})
  const args={id:item.id,version:versionOf(ctx),map:'strain',width:256,height:256}
  const call=async(patch,options={capture:true},access='control')=>
    runEditorCommand(ctx,access,'humanoit_garment_fit_map',{...args,...patch},options)
  return {ctx,item,mesh,instance,frames,modes,renderer,camera,call}
}

test('fit maps sample the live displayed panels and restore materials after each native capture',async t=>{
  const {ctx,call,mesh,instance,frames,modes,renderer,camera}=fixture(t)
  const before=structuredClone(ctx.s)
  const initial=modes()
  assert.deepEqual(initial,[[0,true,false],[0,false,true]])
  const strain=await call()
  assert.deepEqual(strain.panels.map(p=>p.id),['front','back'])
  assert.equal(strain.fitStatus,'Waiting')
  assert.equal(strain.baked,false)
  assert.equal(strain.image.mimeType,'image/png')
  const [front,back]=strain.panels
  assert.ok(front.strainPercent.min<0&&front.strainPercent.max>0)
  assert.equal(front.contact.max,1)
  assert.equal(back.contact.max,0)
  const {index,groups,attributes}=mesh.geometry
  const ids=[...new Set(index.array.slice(0,groups[0].count))]
  assert.equal(front.vertices,ids.length)
  assert.equal(front.contact.nearFraction,ids.filter(i=>attributes.contact.getX(i)>=.5).length/ids.length)
  assert.equal(front.strainPercent.mean,ids.reduce((sum,i)=>sum+100*attributes.strain.getX(i),0)/ids.length)
  assert.deepEqual(frames[0],[[1,false,true],[1,false,true]])
  assert.deepEqual(frames.at(-1),initial)
  assert.deepEqual(renderer.size,[800,400,2])
  assert.equal(camera.aspect,2)
  assert.equal(camera.position.x,0)
  assert.ok(instance.group.visible)
  frames.length=0
  const contact=await call({map:'contact',angle:'current'})
  assert.deepEqual(contact.panels,strain.panels)
  assert.ok(contact.cameraKey)
  assert.match(contact.legend,/pressure/)
  assert.deepEqual(frames[0],[[2,false,true],[2,false,true]])
  assert.deepEqual(modes(),initial)
  assert.deepEqual(ctx.s,before)
})

test('fit maps restore a prior overlay and framing on occlusion and capture failure',async t=>{
  const {ctx,mesh,instance,modes,renderer,camera,call}=fixture(t)
  garmentUniforms(mesh.material[1]).g_diagnostic.value=3
  const initial=modes()
  ctx.obscured=true
  await assert.rejects(call({angle:'triptych'}),/obscured/)
  ctx.obscured=false
  ctx.fail=true
  await assert.rejects(call(),/encode failed/)
  assert.deepEqual(modes(),initial)
  assert.equal(camera.position.x,0)
  assert.deepEqual(renderer.size,[800,400,2])
  assert.ok(instance.group.visible)
})

test('fit maps require capture permission, valid display data and a current, visible sewn layer',async t=>{
  const {ctx,call,frames,mesh,item}=fixture(t)
  await assert.rejects(call({},{capture:true},'inspect'),/Inspect only/)
  await assert.rejects(call({},{files:true}),/allow viewport captures/)
  await assert.rejects(call({map:'pressure'}),/Invalid editor arguments/)
  await assert.rejects(call({version:crypto.randomUUID()}),/Outfit changed/)
  ctx.motion.dynamic=true
  await assert.rejects(call(),/Pause motion/)
  ctx.motion.dynamic=false
  mesh.geometry.attributes.strain.array.fill(NaN)
  await assert.rejects(call(),/live fit data/)
  item.visible=false
  await assert.rejects(call({version:versionOf(ctx)}),/visible sewn pattern/)
  assert.equal(frames.length,0)
})
