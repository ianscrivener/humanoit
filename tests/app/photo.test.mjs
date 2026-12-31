import test from 'node:test'
import assert from 'node:assert/strict'
import {capture,photo,thumbnail} from '../../src/app/photo.js'

function scene(t){
  const calls=[]
  const g={
    save(){},scale(){},restore(){},createRadialGradient(){return {addColorStop(){}}},
    fillRect(...rect){calls.push([typeof this.fillStyle==='string'?this.fillStyle:'gradient',...rect])},
    drawImage(image,...rect){calls.push(['image',...rect])}
  }
  const before=globalThis.document
  globalThis.document={createElement:()=>({
    getContext:()=>g,toDataURL:()=>'',
    toBlob(done){done([this.width,this.height])}
  })}
  t.after(()=>{
    if(before)globalThis.document=before
    else delete globalThis.document
  })
  const sizes=[]
  const stage={render(){},renderer:{
    domElement:{width:360,height:640},capabilities:{maxTextureSize:4096},
    getSize(v){return v.set(this.domElement.width/this.ratio,this.domElement.height/this.ratio)},
    ratio:1,getPixelRatio(){return this.ratio},
    setDrawingBufferSize(w,h,ratio){
      sizes.push([w,h,ratio])
      this.ratio=ratio
      Object.assign(this.domElement,{width:w*ratio,height:h*ratio})
    }
  }}
  const look={light:'daylight',backdrop:'#123AbC'}
  return {ctx:{stage,s:{look}},look,calls,sizes}
}

test('an opaque capture and a square thumbnail use the same solid backdrop',t=>{
  const {ctx,calls}=scene(t)
  photo(ctx)
  thumbnail(ctx)
  assert.deepEqual(calls,[
    ['#123AbC',0,0,360,640],['image',0,0,360,640],
    ['#123AbC',0,0,240,240],['image',0,140,360,360,0,0,240,240]
  ])
})

test('an isolated hand portrait fits fully inside its square thumbnail',t=>{
  const {ctx,calls}=scene(t)
  ctx.isolatedHands=true
  thumbnail(ctx)
  photo(ctx,240,true,true)
  photo(ctx,320,false,true)
  assert.deepEqual(calls,[
    ['#123AbC',0,0,240,240],['image',52.5,0,135,240],
    ['image',52.5,0,135,240],
    ['image',0,0,180,320]
  ])
})

test('a landscape hand view retains the usual centered thumbnail crop',t=>{
  const {ctx,calls}=scene(t)
  ctx.isolatedHands=true
  Object.assign(ctx.stage.renderer.domElement,{width:640,height:360})
  thumbnail(ctx)
  assert.deepEqual(calls.at(-1),['image',140,0,360,360,0,0,240,240])
})

test('the saved gate determines the still and thumbnail while a wider reference board is open',t=>{
  const {ctx,calls,sizes}=scene(t)
  ctx.stage.cropGate=9/16
  ctx.dom={references:{active:true}}
  Object.assign(ctx.stage.renderer.domElement,{width:960,height:640})
  const out=photo(ctx)
  assert.deepEqual([out.width,out.height],[360,640])
  assert.deepEqual(sizes,[[360,640,1],[960,640,1]])
  thumbnail(ctx)
  assert.deepEqual(calls.at(-1),['image',52.5,0,135,240])
  Object.assign(ctx.stage.renderer.domElement,{width:270,height:720})
  const tall=photo(ctx)
  assert.deepEqual([tall.width,tall.height],[270,480])
})

test('high resolution capture uses the exact gate before rounding and restores the live buffer',async t=>{
  const {ctx,sizes}=scene(t),{stage}=ctx
  stage.cropGate=4/7
  stage.floors=[{visible:true},{visible:false}]
  stage.renderer.ratio=2
  Object.assign(stage.renderer.domElement,{width:458,height:800})
  const exportPNG=()=>capture(ctx,{size:2048,transparent:true})
  assert.deepEqual(await exportPNG(),[1170,2048])
  assert.deepEqual(sizes,[[1170,2048,1],[229,400,2]])
  assert.deepEqual(stage.floors,[{visible:true},{visible:false}])
  stage.cropGate=0
  assert.deepEqual(await exportPNG(),[1172,2048])
})

test('a failed still also restores the reference board and hidden floors',async t=>{
  const {ctx}=scene(t),{stage}=ctx
  stage.cropGate=.5
  stage.floors=[{visible:true}]
  stage.render=options=>{if(options?.studioOnly)throw Error('render failed')}
  ctx.dom={references:{active:true}}
  await assert.rejects(capture(ctx,{size:0,transparent:true}),/render failed/)
  assert.deepEqual(stage.renderer.domElement,{width:360,height:640})
  assert.equal(stage.floors[0].visible,true)
})

test('transparent output skips the backdrop and ordinary moods keep their gradient',t=>{
  const {ctx,calls,look}=scene(t)
  photo(ctx,Infinity,false,true)
  delete look.backdrop
  photo(ctx)
  look.backdrop='invalid'
  photo(ctx)
  assert.deepEqual(calls.map(c=>c[0]),['image','gradient','image','gradient','image'])
})

test('native imported background appears once and is hidden and restored for transparent captures',t=>{
  const {ctx,calls}=scene(t),sky={isTexture:true}
  ctx.stage.scene={background:sky,environment:sky}
  let expected=sky
  ctx.stage.render=()=>assert.equal(ctx.stage.scene.background,expected)
  photo(ctx)
  assert.deepEqual(calls,[['image',0,0,360,640]])
  expected=null
  photo(ctx,Infinity,false,true)
  assert.equal(ctx.stage.scene.background,sky)
  assert.equal(ctx.stage.scene.environment,sky)
  ctx.stage.render=()=>{throw Error('failed')}
  assert.throws(()=>photo(ctx,Infinity,false,true),/failed/)
  assert.equal(ctx.stage.scene.background,sky)
})

test('graphics recovery uses the ordinary backdrop for opaque stills and retains the imported scene',t=>{
  const {ctx,calls}=scene(t),sky={isTexture:true}
  ctx.stage.scene={background:sky,environment:sky}
  ctx.stage.safeGraphics=true
  ctx.stage.render=()=>{
    assert.equal(ctx.stage.scene.background,null)
    assert.equal(ctx.stage.scene.environment,sky)
  }
  photo(ctx)
  assert.deepEqual(calls.map(c=>c[0]),['#123AbC','image'])
  assert.equal(ctx.stage.scene.background,sky)
  ctx.stage.render=()=>{throw Error('failed')}
  assert.throws(()=>photo(ctx),/failed/)
  assert.equal(ctx.stage.scene.background,sky)
})
