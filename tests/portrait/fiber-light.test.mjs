import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three'
import {chromium} from 'playwright-core'
import {fuzzGLSL} from '../../src/skin/diffusion.js'
import {fiberColor,lightFibers,updateFiberFrame,fiberLOD} from '../../src/portrait/fiber-light.js'
import {groomVisibility} from '../../src/portrait/fiber-visibility.js'
import {fiberShadows,fiberBlend} from '../../src/portrait/fiber-shadow.js'

function strip(layer='beard',look={}){
  const g=new T.BufferGeometry()
  const p=[],n=[],uv=[],colors=[],ids=[]
  for(let i=0;i<12;i++){
    for(let k=0;k<=2;k++){
      const v=p.length/3
      if(k)ids.push(v-2,v-1,v,v-1,v+1,v)
      for(const s of [0,1]){
        p.push(i*.00008+(s-.5)*.00009,1.57+k*.001,.09+k*.00025)
        n.push(0,0,1)
        uv.push(s,k/2)
        colors.push(.25,.09,.04,1)
      }
    }
  }
  g.setAttribute('position',new T.Float32BufferAttribute(p,3))
  g.setAttribute('normal',new T.Float32BufferAttribute(n,3))
  g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  g.setAttribute('color',new T.Float32BufferAttribute(colors,4))
  g.setIndex(ids)
  return updateFiberFrame(lightFibers(new T.Mesh(g,null),look,layer))
}
function compile(material){
  const shader={...T.ShaderLib.standard,uniforms:{}}
  material.onBeforeCompile(shader)
  return shader
}
function setup(){
  const scene=new T.Scene(),face=new T.Group()
  const body=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshStandardMaterial())
  const light=new T.DirectionalLight()
  light.position.set(-1,1,1)
  const mesh=strip(),long=strip('mustache',{mustacheLengthMm:20})
  face.add(mesh,long)
  scene.add(body,face,light)
  fiberShadows(body,{face,group:face})
  const renderer={info:{render:{frame:0}},getCurrentViewport:v=>v.set(0,0,512,512)}
  const camera=new T.OrthographicCamera(-.5,.5,.5,-.5)
  function prepare(zoom){
    camera.zoom=zoom
    camera.updateProjectionMatrix()
    scene.updateMatrixWorld()
    renderer.info.render.frame++
    body.onBeforeRender(renderer,scene,camera,body.geometry,body.material)
  }
  return {body,mesh,long,face,renderer,scene,camera,prepare,light}
}

test('fiber pigment remains deterministic across whitening, melanin, tint and linked layers',()=>{
  const options={beardVariation:0,mustacheVariation:0,beardColor:'#583725',mustacheColor:'#ffddee'}
  const seed=.71,c=new T.Color()
  const plain=fiberColor(options,'beard',seed)
  assert.deepEqual(plain,new T.Color(options.beardColor))
  const darker=fiberColor({...options,beardMelanin:45},'beard',seed)
  assert.ok(darker.r<plain.r&&darker.b<plain.b)
  const warmer=fiberColor({...options,beardRedness:100},'beard',seed)
  assert.ok(warmer.r/warmer.g>plain.r/plain.g)
  const gray=fiberColor({...options,beardGray:100},'beard',seed)
  assert.equal(fiberColor(options,'beard',seed,0,c,1),c)
  assert.deepEqual(gray,c)
  const dye={...options,beardDye:100,beardDyeColor:'#007fab'}
  assert.deepEqual(fiberColor(dye,'mustache',seed),new T.Color(dye.beardDyeColor))
  assert.deepEqual(fiberColor({...dye,mustacheLinked:false},'mustache',seed),new T.Color(dye.mustacheColor))
  assert.deepEqual(fiberColor(options,'beard',seed),plain)
})

test('tangent and clearance follow a reused position buffer and reset at every root',()=>{
  const mesh=strip()
  const {position,fiberTangent:axis,fiberOffset:offset}=mesh.geometry.attributes
  const original=position.array.slice()
  assert.ok(axis.getY(4)>.95&&axis.getY(6)>.95)
  assert.ok(Math.abs(axis.getW(4)-.0005)<1e-7)
  assert.equal(axis.getW(6),0)
  assert.equal(offset.getX(0),-offset.getX(1))
  updateFiberFrame(mesh)
  assert.deepEqual(position.array,original)
  const v=axis.version
  position.setY(5,1.566)
  position.setY(4,1.566)
  updateFiberFrame(mesh)
  assert.ok(axis.version>v)
  assert.ok(axis.getY(4)<-.9&&axis.getY(6)>.9)
  position.array.fill(0)
  updateFiberFrame(mesh)
  assert.ok(axis.array.every(Number.isFinite))
})

test('active skin and fibers share the same optical field across camera and lighting changes',()=>{
  const {body,mesh,long,prepare,light}=setup()
  const inactive=compile(body.material)
  assert.doesNotMatch(inactive.vertexShader,/sampler3D fiberField/)
  prepare(4)
  const shader=compile(body.material),fiber=compile(mesh.material)
  assert.match(shader.vertexShader,/sampler3D fiberField/)
  assert.doesNotMatch(shader.fragmentShader,/sampler3D fiberField/)
  assert.equal(shader.uniforms.fiberField,inactive.uniforms.fiberField)
  const near=shader.uniforms.fiberField.value
  assert.equal(fiber.uniforms.fiberField.value,near)
  assert.equal(near.format,T.RedFormat)
  const nearVersion=near.version
  assert.ok(fiber.uniforms.fiberKeyVS.value.x<0)
  light.position.x=1
  prepare(3)
  assert.equal(near.version,nearVersion)
  assert.ok(fiber.uniforms.fiberKeyVS.value.x>0)
  prepare(1)
  const tex=shader.uniforms.fiberField.value
  assert.equal(fiber.uniforms.fiberField.value,tex)
  const bytes=tex.image.data,mid=bytes.length/2
  assert.ok(bytes.subarray(0,mid).some(v=>v>0))
  assert.ok(bytes.subarray(mid).some(v=>v>0))
  assert.ok(near.image.data.every((x,i)=>x===bytes[mid+4*i]),'both paths give identical extinction')
  const first=tex.version
  mesh.visible=false
  prepare(1)
  assert.ok(tex.version>first)
  assert.ok(bytes.subarray(0,mid).every(v=>!v),'long overhangs do not imprint on distant skin')
  assert.ok(bytes.subarray(mid).some(v=>v>0),'they still cast light-dependent shadows')
  long.visible=false
  prepare(1)
  assert.doesNotMatch(compile(body.material).fragmentShader,/fiberFilm/)
  mesh.visible=true
  lightFibers(mesh,{beardRootShadow:0},'beard')
  prepare(1)
  assert.ok(bytes.subarray(mid).every(v=>!v))
  assert.ok(bytes.subarray(0,mid).some(v=>v>0))
  let disposed=false
  tex.addEventListener('dispose',()=>disposed=true)
  body.material.dispose()
  assert.ok(disposed)
})

test('film and geometry crossfade smoothly and omit only the current camera draw',()=>{
  const {mesh,renderer,scene,camera,prepare,long}=setup()
  prepare(5)
  assert.equal(fiberLOD(mesh),0)
  prepare(1.55)
  assert.ok(fiberLOD(mesh)>0&&fiberLOD(mesh)<1)
  prepare(.4)
  assert.equal(fiberLOD(mesh),1)
  assert.equal(fiberLOD(long),0)
  const g=mesh.geometry,n=g.drawRange.count
  mesh.material.onBeforeRender(renderer,scene,camera,g)
  assert.equal(g.drawRange.count,0)
  mesh.onAfterRender(renderer,scene,camera,g,mesh.material)
  assert.equal(g.drawRange.count,n)
  mesh.material.onBeforeRender(renderer,scene,camera.clone(),g)
  assert.equal(g.drawRange.count,n)
  assert.equal(fiberLOD(mesh),0)
  assert.equal(fiberBlend('high',.1),0)
  assert.ok(fiberBlend('low',1.1)>fiberBlend('auto',1.1))
  lightFibers(mesh,{fiberDebug:'roots'},'beard')
  prepare(.4)
  assert.equal(fiberLOD(mesh),0)
})

test('transient isolation separates local shadows and distant pigment, and restores both',()=>{
  const {body,mesh,long,prepare}=setup()
  long.visible=false
  const set=flags=>{
    lightFibers(mesh,{[groomVisibility]:flags},'beard')
    prepare(.3)
  }
  set({beard:false})
  assert.equal(mesh.material.visible,false)
  assert.doesNotMatch(compile(body.material).fragmentShader,/fiberFilm/)
  set({beard:false,shadowOnly:true})
  assert.equal(compile(mesh.material).uniforms.fiberShadowOnly.value,true)
  assert.equal(fiberLOD(mesh),0)
  const field=compile(body.material).uniforms.fiberField.value.image.data
  assert.ok(field.subarray(0,field.length/2).every(x=>!x))
  assert.ok(field.subarray(field.length/2).some(x=>x))
  set({shadow:false})
  assert.equal(fiberLOD(mesh),1)
  assert.ok(field.subarray(0,field.length/2).some(x=>x))
  assert.ok(field.subarray(field.length/2).every(x=>!x))
  set()
  assert.equal(mesh.material.visible,true)
  assert.ok(field.subarray(field.length/2).some(x=>x))
})

test('the film follows local motion and clears old cells through near and distant transitions',()=>{
  const {body,mesh,face,prepare,long}=setup()
  long.visible=false
  prepare(.5)
  const {fiberField}=compile(body.material).uniforms
  const tex=fiberField.value,bytes=tex.image.data,original=bytes.slice(),first=tex.version
  face.position.z=.3
  prepare(.5)
  assert.equal(first,tex.version,'rigid motion stays in follower space')
  mesh.position.x=.04
  prepare(.5)
  assert.ok(tex.version>first)
  assert.ok(bytes.every((v,i)=>!v||!original[i]),'no coverage left at old location')
  prepare(5)
  assert.equal(fiberField.value.format,T.RedFormat)
  mesh.position.x=0
  prepare(.5)
  assert.equal(fiberField.value,tex)
  assert.deepEqual(bytes,original)
})

test('vellus area follows the actual shafts, independently of extinction and other layers',()=>{
  const {body,mesh,long,face,prepare}=setup()
  mesh.visible=long.visible=false
  const fuzz=strip('fuzz',{fuzzRootShadow:0})
  face.add(fuzz)
  const {fiberField}=compile(body.material).uniforms
  function read(zoom){
    prepare(zoom)
    const {format,image:{data}}=fiberField.value
    const stride=format===T.RGFormat?2:4
    const bytes=stride===2?data:data.subarray(data.length/2)
    let shadow=0,area=0
    for(let i=0;i<bytes.length;i+=stride){
      shadow+=bytes[i]
      area+=(bytes[i+1]/255)**2
    }
    return {area,shadow}
  }
  const bare=read(4)
  assert.equal(bare.shadow,0)
  // 12 strips, two equally long segments each, normalized to 2.5 mm cells.
  const expected=12*2*Math.hypot(1,.25)*.09*fuzz.material.opacity/(2.5**2)
  assert.ok(Math.abs(bare.area/expected-1)<.025)
  assert.deepEqual(read(.4),bare)
  fuzz.material.opacity*=.5
  assert.ok(Math.abs(read(4).area/bare.area-.5)<.02)
  lightFibers(fuzz,{fuzzRootShadow:100},'fuzz')
  const lit=read(4)
  assert.ok(lit.shadow>0)
  assert.equal(lit.area,bare.area)
  long.visible=mesh.visible=true
  assert.equal(read(.4).area,bare.area)
  for(const visibility of [{shadowOnly:true},{fuzz:false}]){
    lightFibers(fuzz,{[groomVisibility]:visibility},'fuzz')
    assert.equal(read(.4).area,0)
    prepare(4)
    assert.equal(fiberField.value.format,T.RedFormat)
  }
  lightFibers(fuzz,{},'fuzz')
  assert.equal(read(4).area,bare.area)
  body.material.dispose()
})

test('the analytical sheen gives way to projected fuzz coverage and returns with the film',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const [covered,half,film,bare,onAxis,fine,zero,saturated]=await page.evaluate(source=>{
      const gl=document.createElement('canvas').getContext('webgl2')
      const program=gl.createProgram()
      function attach(type,code){
        const shader=gl.createShader(type)
        gl.shaderSource(shader,code)
        gl.compileShader(shader)
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
        gl.attachShader(program,shader)
      }
      attach(gl.VERTEX_SHADER,'#version 300 es\nvoid main(){ gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.; }')
      attach(gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 color;uniform vec4 args;'+source+
        'void main(){ color=vec4(unresolvedFuzz(args.x,args.y,args.z,args.w),0.,0.,1.); }')
      gl.linkProgram(program)
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
      gl.useProgram(program)
      gl.viewport(0,0,1,1)
      const args=gl.getUniformLocation(program,'args'),pixel=new Uint8Array(4)
      function read(fade,area=.015,cosine=.08,amount=.22){
        gl.uniform4f(args,amount,cosine,area,fade)
        gl.drawArrays(gl.POINTS,0,1)
        gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel)
        return pixel[0]
      }
      return [read(0),read(.5),read(1),read(0,0),read(0,.015,1),read(0,.001),read(0,1,0,0),read(0,1,0)]
    },fuzzGLSL)
    assert.equal(film,Math.round(.22*255))
    assert.equal(bare,film)
    assert.ok(covered>0&&covered<half&&half<film)
    assert.ok(Math.abs(2*half-film-covered)<=1)
    assert.ok(covered<fine&&fine<=bare&&covered<onAxis&&onAxis<=bare)
    assert.equal(zero,0)
    assert.equal(saturated,0)
  }finally{await browser.close()}
})

// Triangles smaller than a pixel, with the edge of the stubble film running
// through them. Multisampling may only blend the colors of the plain render.
test('the distant film stays within its own colors on multisampled subpixel triangles',async()=>{
  const {build}=await import('esbuild')
  const script=await build({stdin:{resolveDir:process.cwd(),contents:`
    import * as T from 'three'
    import {lightFibers,updateFiberFrame} from './src/portrait/fiber-light.js'
    import {fiberShadows} from './src/portrait/fiber-shadow.js'
    window.fixture={T,lightFibers,updateFiberFrame,fiberShadows}
  `},bundle:true,write:false,logLevel:'error',define:{'import.meta.env':'undefined'},external:['node:*','*/package-store.mjs']})
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage(),errors=[]
    page.on('console',m=>{if(m.type()==='error'||/GL_INVALID/.test(m.text()))errors.push(m.text())})
    await page.addScriptTag({content:script.outputFiles[0].text})
    const {plain,smooth,fade}=await page.evaluate(()=>{
      const {T,lightFibers,updateFiberFrame,fiberShadows}=window.fixture
      const size=64,renderer=new T.WebGLRenderer(),scene=new T.Scene(),face=new T.Group()
      const camera=new T.OrthographicCamera(-.08,.08,.08,-.08,.01,2)
      camera.position.set(0,1.57,1)
      const sheet=new T.PlaneGeometry(.2,.2,150,150).translate(0,1.57,.09)
      const body=new T.Mesh(sheet,new T.MeshStandardMaterial({color:0xc2956b,roughness:1}))
      const points=[],normals=[],uvs=[],colors=[],ids=[]
      for(let i=0;i<3000;i++){
        const x=((i*.6180339)%1-.5)*.07,y=1.57+((i*.7548777)%1-.5)*.07
        for(let k=0;k<2;k++)for(const s of [0,1]){
          points.push(x+(s-.5)*.0003,y-k*.0012,.0905)
          normals.push(0,0,1)
          uvs.push(s,k)
          colors.push(.1,.06,.04,1)
        }
        ids.push(4*i,4*i+1,4*i+2,4*i+1,4*i+3,4*i+2)
      }
      const g=new T.BufferGeometry()
      g.setAttribute('position',new T.Float32BufferAttribute(points,3))
      g.setAttribute('normal',new T.Float32BufferAttribute(normals,3))
      g.setAttribute('uv',new T.Float32BufferAttribute(uvs,2))
      g.setAttribute('color',new T.Float32BufferAttribute(colors,4))
      g.setIndex(ids)
      const beard=updateFiberFrame(lightFibers(new T.Mesh(g,null),{},'beard'))
      face.add(beard)
      scene.add(body,face,new T.HemisphereLight(0xffffff,0xffffff,2))
      fiberShadows(body,{face,group:face,faceFidelity:true})
      // Ranges per channel over the whole sheet, which fills the frame.
      function range(samples){
        const target=new T.WebGLRenderTarget(size,size,{colorSpace:T.SRGBColorSpace,samples})
        const pixels=new Uint8Array(size*size*4)
        renderer.setRenderTarget(target)
        renderer.render(scene,camera)
        renderer.readRenderTargetPixels(target,0,0,size,size,pixels)
        target.dispose()
        return [0,1,2].map(c=>{
          const values=pixels.filter((_,i)=>i%4===c)
          return [Math.min(...values),Math.max(...values)]
        })
      }
      const plain=range(0),smooth=range(4)
      const shader={uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader}
      body.material.onBeforeCompile(shader,renderer)
      return {plain,smooth,fade:shader.uniforms.fiberBlend.value}
    })
    assert.deepEqual(errors,[])
    assert.equal(fade,1)
    for(const [i,[min,max]] of plain.entries()){
      assert.ok(max-min>5,'the film edge crosses the sheet: '+JSON.stringify(plain))
      assert.ok(smooth[i][0]>=min-3&&smooth[i][1]<=max+3,JSON.stringify({plain,smooth}))
    }
  }finally{await browser.close()}
})
