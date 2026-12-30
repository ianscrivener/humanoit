import test from 'node:test'
import assert from 'node:assert/strict'
import {BufferGeometry,BufferAttribute,DirectionalLight,Group,Mesh,PerspectiveCamera,Vector3} from 'three'
import {qualitySet,verifiedQuality} from '../../src/studio/quality.js'
import {faceGeometry,boundSkinMaps,applyFaceTier,faceTier,faceTiers} from '../../src/studio/face-quality.js'
import {precisionNear} from '../../src/studio/optics.js'
import {faceSnapshot} from '../../src/app/face-comparison.js'
import {validateFidelity} from '../../src/portrait/fidelity-settings.js'
import {lightFibers,fiberState} from '../../src/portrait/fiber-light.js'

test('face delivery changes profile and fiber settings together without overwriting custom edits',()=>{
  const quality=qualitySet()
  quality.studio=true
  quality.profiles[0].flags.PreviewScreenPercentage=115
  quality.profiles.push({...structuredClone(quality.profiles[0]),name:'Portrait'})
  const before=structuredClone(quality)
  const look={faceFidelity:true,exposure:2,skinMotion:false,quality}
  assert.equal(faceTier(look),undefined)
  for(const tier of faceTiers){
    applyFaceTier(look,tier)
    assert.equal(faceTier(look),tier)
    assert.equal(look.quality.studio,undefined)
    assert.deepEqual(look.quality.profiles,quality.profiles)
    assert.equal(look.exposure,2)
    assert.equal(look.skinMotion,false)
    assert.deepEqual(verifiedQuality(look.quality),look.quality)
    validateFidelity(look)
    assert.deepEqual(quality,before)
  }
  look.fiberOutput='none'
  assert.equal(faceTier(look),undefined)
})

test('face geometry follows visible indexed or unindexed draw ranges, active roots and fades',()=>{
  const geometry=new BufferGeometry()
  geometry.setAttribute('position',new BufferAttribute(new Float32Array(27),3))
  const mesh=new Mesh(geometry)
  const group=new Group(),layer=new Mesh(geometry.clone()),hidden=new Group()
  layer.geometry.setIndex([1,2,3,4,5,6])
  layer.geometry.setDrawRange(3,12)
  lightFibers(layer,{},'fuzz')
  layer.userData.faceFibers={roots:[{},{}],shavedRoots:[{}]}
  fiberState(layer).fiberFade.value=.75
  hidden.visible=false
  hidden.add(layer.clone())
  group.add(layer,hidden)
  const figure={mesh,portrait:{group}}
  assert.deepEqual(faceGeometry(figure),{
    surface:3,layers:[{name:'fuzz',triangles:1,roots:2,shaved:1,fade:.75}]
  })
  layer.visible=false
  assert.deepEqual(faceGeometry(figure).layers,[])
})

test('reports actual texture dimensions including arrays and omits unavailable resources',()=>{
  const texture=(width,height,depth)=>({value:{isTexture:true,image:{width,height,depth}}})
  assert.deepEqual(boundSkinMaps({dermis:texture(128,128,4),customAlbedo:texture(1024,512),
    skinMicro:{value:null},skinDiffusion:texture(32,32),empty:texture(1,1)}),
    [['Dermis','128 × 128 × 4'],['Color atlas','1024 × 512']])
})

function session(){
  const camera=new PerspectiveCamera(28,1,.01,80),target=new Vector3(0,1,0)
  camera.position.set(0,1,2)
  const key=new DirectionalLight()
  key.target.position.copy(target)
  key.position.set(0,2,1)
  const light={activeKey:key,points:[]}
  for(const id of ['activeFill','edge','back','hemi'])light[id]=new DirectionalLight()
  const uniforms={clayMode:{value:0}},figure={surface:{uniforms,material:{userData:{}}},portrait:{face:{visible:true}}}
  const renderer={shadowMap:{needsUpdate:false}}
  const stage={camera,orbit:{target},figure,light,renderer,render(){this.redrawn=true},
    pipeline:{id:'realistic',look:{light:'daylight',exposure:1}}}
  const view={save:()=>({position:camera.position.toArray(),target:target.toArray(),up:camera.up.toArray()})}
  return {stage,view}
}
function observe({stage}){
  return {
    key:stage.light.activeKey.position.toArray(),clay:stage.figure.surface.uniforms.clayMode.value,
    camera:stage.camera.position.toArray(),rotation:stage.camera.quaternion.toArray(),target:stage.orbit.target.toArray()
  }
}

test('comparison repeats the fixed camera through three light angles and clay, then restores the live view',()=>{
  const ctx=session(),before=observe(ctx)
  const a=faceSnapshot(ctx,null,observe)
  assert.deepEqual(observe(ctx),before)
  assert.deepEqual(a.images[0],before)
  assert.ok(a.images[1].key[0]<0&&a.images[2].key[0]>0)
  assert.equal(a.images[1].key[1],2)
  assert.deepEqual(a.images[3],{...before,clay:1})
  ctx.stage.camera.position.x=2
  ctx.stage.camera.rotateY(1)
  ctx.stage.orbit.target.x=.35
  const after=observe(ctx)
  const b=faceSnapshot(ctx,a,observe)
  assert.deepEqual(b.images,a.images)
  assert.deepEqual(observe(ctx),after)
  assert.equal(ctx.stage.redrawn,true)
  assert.equal(ctx.stage.renderer.shadowMap.needsUpdate,true)
  ctx.stage.pipeline.look.exposure=2
  assert.notEqual(faceSnapshot(ctx,a,observe).lighting,a.lighting)
})

test('failed relighting or clay passes cannot leak into the viewport or project',()=>{
  for(const failAt of [2,4]){
    const ctx=session(),before=observe(ctx),look=structuredClone(ctx.stage.pipeline.look)
    let i=0
    assert.throws(()=>faceSnapshot(ctx,null,()=>{if(++i===failAt)throw Error('capture failed')}),/capture failed/)
    assert.deepEqual(ctx.stage.pipeline.look,look)
    assert.deepEqual(observe(ctx),before)
    assert.equal(ctx.stage.redrawn,true)
  }
})

test('comparison guards unstable frames and projection changes before rendering',()=>{
  const ctx=session(),a=faceSnapshot(ctx,null,observe)
  ctx.stage.camera.fov=15
  assert.throws(()=>faceSnapshot(ctx,a,assert.fail),/lens/)
  ctx.view.spin=true
  assert.throws(()=>faceSnapshot(ctx,null,assert.fail),/Pause/)
  ctx.view.spin=false
  ctx.stage.pipeline.id='anime'
  assert.throws(()=>faceSnapshot(ctx,null,assert.fail),/Realistic/)
})


test('snapshots never blend pending texture data or moving eyes with another frame',()=>{
  const ctx=session()
  ctx.stage.figure.surface.overrides={pending:true}
  assert.throws(()=>faceSnapshot(ctx,null,assert.fail),/textures/)
  ctx.stage.figure.surface.overrides.pending=false
  ctx.eyes={mode:'idle'}
  assert.throws(()=>faceSnapshot(ctx,null,assert.fail),/eye motion/)
  ctx.eyes.mode='off'
  ctx.stage.figure.surface.material.userData.skinLibraryStatus='Loading skin…'
  assert.throws(()=>faceSnapshot(ctx,null,assert.fail),/Loading skin/)
  assert.equal(ctx.stage.redrawn,undefined)
})

test('a dolly can change depth precision without invalidating the comparison lens',()=>{
  const ctx=session(),{stage}=ctx
  stage.lensNear=stage.camera.near
  stage.camera.position.z=5
  stage.camera.near=precisionNear(stage.lensNear,80,4)
  const baseline=faceSnapshot(ctx,null,observe)
  stage.camera.position.z=6
  stage.camera.near=precisionNear(stage.lensNear,80,5)
  assert.deepEqual(faceSnapshot(ctx,baseline,observe).images,baseline.images)
  stage.lensNear=.02
  assert.throws(()=>faceSnapshot(ctx,baseline,assert.fail),/lens/)
})
