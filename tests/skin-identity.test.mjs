import test from 'node:test'
import assert from 'node:assert/strict'
import {toneSwatch,estimateTone,restSwatch,matchTone} from '../src/skin/tone.js'
import {skinGroups,skinDefaults,readSkin,applyFinish} from '../src/skin/parameters.js'
import {readSkinFile,skinValues} from '../src/skin/file.js'
import {skinMaterial} from '../src/skin/material.js'
import {complexionUniforms} from '../src/portrait/complexion.js'

test('two-axis skin estimates preserve in-gamut swatches and bound external colors',()=>{
  for(let h=0;h<=10;h++)for(let d=0;d<=10;d++){
    const swatch=toneSwatch(h/10,d/10),fit=estimateTone(swatch)
    assert.ok(fit.error<1)
    assert.ok(Math.abs(fit.warmth-h/10)<.06)
    assert.ok(Math.abs(fit.depth-d/10)<.008)
    assert.equal(toneSwatch(fit.warmth,fit.depth),fit.swatch)
  }
  for(const target of ['#00ff00','#ffffff','#000000','#0000ff']){
    const fit=estimateTone(target)
    assert.ok(fit.error>10)
    assert.ok(fit.warmth>=0&&fit.warmth<=1&&fit.depth>=0&&fit.depth<=1)
  }
  assert.throws(()=>estimateTone('#fff'))
  assert.throws(()=>toneSwatch(NaN,0))
})

test('target fitting accounts for the active pigment settings and preserves them',()=>{
  const skin=readSkin({skinMelanin:18,skinBlood:43,skinWarmth:-20,skinSaturation:115})
  const copy={...skin},target=restSwatch(toneSwatch(.45,.55),skin)
  const fitted=matchTone(target,skin)
  assert.ok(fitted.error<2)
  assert.equal(restSwatch(fitted.base,skin),fitted.swatch)
  assert.notEqual(fitted.base,target)
  assert.deepEqual(matchTone(target,skin),fitted)
  assert.ok(matchTone('#00ff00',skin).error>50)
  assert.deepEqual(skin,copy)
})

test('skin JSON preserves the individual fields and skips project and inspector switches',()=>{
  const format='humanoit-skin-1'
  const controls=skinGroups.filter(g=>g.fidelity).flatMap(g=>g.controls)
  const selected=Object.fromEntries(controls.map(c=>[c.id,c.max]))
  const look={skin:'#a56547',faceFidelity:true,skinMotionDiagnostic:2,...selected,
    skinMotion:false,skinMotionProcedural:false,skinMotionColor:26,skinMotionRelief:141}
  applyFinish(look,'Oily')
  const skin=skinValues(look)
  assert.deepEqual(readSkinFile({format,skin}),skin)
  for(const [id,value] of Object.entries(selected))assert.equal(skin[id],value)
  assert.ok(!('faceFidelity' in skin||'skinMotionDiagnostic' in skin))
  assert.equal(skin.skinMotion,false)
  assert.equal(skin.skinMotionProcedural,false)
  assert.equal(skin.skinMotionColor,26)
  assert.equal(skin.skinMotionRelief,141)
  for(const patch of [{skinPorePattern:10},{skinBroadPattern:.5},{skinSpeckHue:NaN},{skinMotion:1},{skinMotionColor:201}]){
    assert.throws(()=>readSkinFile({format,skin:{...skin,...patch}}))
  }
  for(const {id} of controls)delete skin[id]
  const legacy=readSkinFile({format,skin})
  for(const {id} of controls)assert.equal(legacy[id],skinDefaults[id])
  assert.equal(readSkin({skinPorePattern:1.6}).skinPorePattern,2)
})

test('opt-in pore, broad and fine uniforms are independent and local to each figure',()=>{
  const a=complexionUniforms(),b=complexionUniforms(),ma=skinMaterial(a),mb=skinMaterial(b)
  try{
    const look={skin:'#c2956b',skinLocalCheekLFlush:32,skinSpeckSeed:17}
    const state=()=>{
      const u=ma.uniforms
      return [u.skinBroadField,u.skinFineField,u.skinPoreFrame,u.skinPoreOffset,u.skinSpeckCover].map(x=>x.value.toArray())
    }
    ma.update(look)
    assert.equal(ma.uniforms.skinPoreOffset.value.w,0)
    look.faceFidelity=true
    ma.update(look)
    const initial=state(),version=a.uniforms.dermis.value.version
    assert.deepEqual(ma.uniforms.skinLocalAccent.value[1].toArray(),[0,.32,0])
    assert.equal(mb.uniforms.skinPoreOffset.value.w,0)
    mb.update({...look,skinLocalCheekLFlush:-50,skinPorePattern:3})
    assert.deepEqual(ma.uniforms.skinLocalAccent.value[1].toArray(),[0,.32,0])
    assert.deepEqual(state(),initial)
    for(const [change,indices] of [[{skin:'#372328'},[]],[{skinBroadPattern:3},[0]],
      [{skinFinePattern:1},[1]],[{skinPorePattern:0},[2,3]],[{skinPoreAngle:-11},[2]],
      [{skinSpeckSeed:11},[4]],[{skinFreckles:100},[]]]){
      ma.update({...look,...change})
      state().forEach((x,i)=>indices.includes(i)?assert.notDeepEqual(x,initial[i]):assert.deepEqual(x,initial[i]))
    }
    ma.update({...look,faceFidelity:false})
    assert.equal(ma.uniforms.skinPoreOffset.value.w,0)
    ma.update(look)
    assert.deepEqual(state(),initial)
    assert.equal(a.uniforms.dermis.value.version,version)
  }finally{ma.dispose();mb.dispose();a.dispose();b.dispose()}
})

// SKIN_BROWSER=1 node --test tests/skin-identity.test.mjs
// No server, package data, model or saved project. Exercise the actual sample
// function on a frontal patch with a synthetic pore texture under WebGL 2.
if(process.env.SKIN_BROWSER==='1')test('live shader separates rest pigment, pores, accents and nested freckles',async t=>{
  const {build}=await import('esbuild'),{chromium}=await import('playwright-core')
  const script=await build({stdin:{resolveDir:process.cwd(),contents:`
    import * as T from 'three'
    import {skinGLSL,skinMaterial} from './src/skin/material.js'
    import {complexionUniforms,dermisGLSL} from './src/portrait/complexion.js'
    import {mapSize,packFaceMap} from './src/skin/face-map.js'
    window.fixture={T,skinGLSL,skinMaterial,complexionUniforms,dermisGLSL,mapSize,packFaceMap}
  `},bundle:true,write:false,define:{'import.meta':'{}'}})
  const browser=await chromium.launch({channel:'chrome',headless:true})
  t.after(()=>browser.close())
  const page=await browser.newPage(),errors=[]
  page.on('console',m=>{if(m.type()==='error'||/GL_INVALID/.test(m.text()))errors.push(m.text())})
  await page.addScriptTag({content:script.outputFiles[0].text})
  const result=await page.evaluate(()=>{
    const {T,skinGLSL,skinMaterial,complexionUniforms,dermisGLSL,mapSize,packFaceMap}=window.fixture
    const renderer=new T.WebGLRenderer(),scene=new T.Scene(),camera=new T.Camera()
    const width=384,height=256,target=new T.WebGLRenderTarget(width,height)
    const a=complexionUniforms(),b=skinMaterial(a)
    const texture=new T.DataTexture(Uint8Array.from({length:256*256*4},(_,i)=>128+53*Math.sin(i*325.784)),256,256)
    texture.wrapS=texture.wrapT=T.RepeatWrapping
    texture.needsUpdate=true
    const uniforms={...a.uniforms,...b.uniforms,skinMicro:{value:texture},tone:{value:new T.Color()},
      lipSurface:{value:null},skinSampleMap:{value:null},skinSample:{value:new T.Vector4()},mode:{value:0},centerY:{value:1.58}}
    const material=new T.ShaderMaterial({uniforms,
      vertexShader:`varying vec3 vLipBand;varying vec4 vFeatures;centroid varying vec3 vOptics;
        void main(){
          vLipBand=vec3(-100.,2.,0.);vFeatures=vec4(0.);vOptics=vec3(0.);
          gl_Position=vec4(position.xy,0.,1.);
        }`,
      fragmentShader:dermisGLSL+skinGLSL+`
        uniform vec3 tone;
        uniform float mode,centerY;
        void main(){
          vec3 p=vec3((gl_FragCoord.xy-vec2(192.,128.))*.00038+vec2(0.,centerY),.118);
          SkinSample s=sampleSkin(p,tone);
          if(mode==1.)gl_FragColor=vec4(.5+s.relief.slope.xy,.5+s.relief.cavity,1.);
          else if(mode==2.)gl_FragColor=vec4(s.oil,s.rough,s.sweat,1.);
          else gl_FragColor=vec4(s.pigment,1.);
        }`})
    scene.add(new T.Mesh(new T.PlaneGeometry(2,2),material))
    renderer.setRenderTarget(target)
    function render(change={},mode=0,y=1.58){
      uniforms.centerY.value=y
      const s={faceFidelity:true,skin:'#c78768',skinFreckles:0,skinFreckleDark:100,...change}
      a.update(s);b.update(s)
      uniforms.tone.value.set(s.skin)
      uniforms.mode.value=mode
      renderer.render(scene,camera)
      const pixels=new Uint8Array(width*height*4)
      renderer.readRenderTargetPixels(target,0,0,width,height,pixels)
      return pixels
    }
    function changed(a,b,side=0){
      let count=0
      for(let i=0;i<a.length;i+=4){
        if(side&&(i/4%width<width/2?1:-1)===side)continue
        if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2])count++
      }
      return count
    }
    const base=render(),relief=render({},1),finish=render({},2),legacy=render({faceFidelity:false})
    const low=render({skinFreckles:20}),high=render({skinFreckles:85})
    const local=render({skinLocalCheekLFlush:100})
    const dot=new Uint8Array(mapSize*mapSize*3)
    for(let y=0;y<mapSize;y++)for(let x=0;x<mapSize;x++){
      if((x-281)**2+(y-166)**2<16)dot[3*(y*mapSize+x)]=255
    }
    const painted={faceMap:packFaceMap(dot),skinMapDepth:100}
    const mark=render(painted),combined=render({...painted,skinFreckles:85})
    const neck=render({},0,1.423),plain=render({faceFidelity:false},0,1.423)
    const below=4*width*210
    const result={
      mark:changed(base,mark),painted:changed(high,combined),markRestored:changed(mark,render(painted)),
      neck:changed(neck.subarray(0,below),plain.subarray(0,below)),
      transition:changed(neck.subarray(below),plain.subarray(below)),
      broad:changed(base,render({skinBroadPattern:3})),fine:changed(base,render({skinFinePattern:2})),
      pores:changed(relief,render({skinPorePattern:0},1)),
      angle:changed(relief,render({skinPoreAngle:-44},1)),
      stable:changed(relief,render({skin:'#8e6462',skinBroadPattern:3,skinFinePattern:2,skinFreckles:99},1)),
      left:changed(base,local,1),right:changed(base,local,-1),
      sheen:changed(finish,render({skinLocalCheekLSheen:100},2)),
      unchangedFinish:changed(finish,render({skinFinePattern:1,skinSpeckSeed:20,skinBroadPattern:0},2)),
      low:changed(base,low),high:changed(base,high),nested:high.every((v,i)=>v<=low[i]),
      hue:changed(high,render({skinFreckles:85,skinSpeckHue:305})),
      off:changed(legacy,render({faceFidelity:false,skinLocalCheekLFlush:100,skinPorePattern:3})),
      restored:changed(base,render())
    }
    b.dispose();a.dispose();texture.dispose();target.dispose();renderer.dispose()
    return result
  })
  assert.deepEqual(errors,[])
  t.diagnostic(JSON.stringify(result))
  for(const k of ['broad','fine','pores','angle','left','sheen','low','hue'])assert.ok(result[k]>300,k)
  for(const k of ['stable','right','unchangedFinish','off','restored'])assert.equal(result[k],0,k)
  assert.ok(result.nested&&result.low<result.high)
  assert.ok(result.mark>15&&result.painted>15&&result.markRestored===0)
  assert.ok(result.neck===0&&result.transition>0)
})
