import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {ShaderChunk} from 'three'
import {fabricGLSL} from '../src/studio/fabric.js'
import {posedMaps} from '../src/studio/posed-maps.js'
import {skinMotion,bindSkinActions,suspendSkinInspection} from '../src/skin/motion.js'

const names=['browRaiseInL','mouthCornerPullR','eyeSquintInnerR','jawOpen','eyeBlinkL']
const look={faceFidelity:true,shade:'studio',posedMaps:true}
test('motion reads the rig by name and combines only on the same side',()=>{
  const read=bindSkinActions(names)
  const {left,right}=read([.75,.4,.5,1.4,0])
  assert.equal(left.raise,.75)
  assert.equal(right.raise,0)
  assert.equal(right.combined,.2)
  assert.equal(left.combined,0)
  assert.equal(left.open,1)
  assert.equal(right.open,1)
  assert.deepEqual(read([NaN,-1,Infinity]),read())
  assert.equal(read([0,1,0,0,1]).right.combined,0)
  const smile=bindSkinActions(['mouthCornerPullL','eyeCheekRaiseL','mouthCornerDepressR'])([1,.24,.8])
  assert.equal(smile.left.combined,0)
  assert.equal(smile.right.depress,.8)
})

test('motion scrubs cleanly and releases inactive posed layers per figure',()=>{
  const maps=posedMaps(),a=skinMotion(maps),b=skinMotion(posedMaps())
  maps.use({posedRaiseColor:2})
  a.frame([1],names,look)
  b.frame([0,.25],names,look)
  assert.equal(a.active,true)
  assert.equal(a.uniforms.motionUpperL.value.x,1)
  assert.equal(maps.uniforms.poseCount.value,1)
  for(const settings of [{skinMotion:false},{faceFidelity:false},{renderStyle:'anime'},
    {shade:'clay'},{creatorMaterials:{enabled:true,inherit:true,lod:'LOD4'}},
    {skinMotionColor:0,skinMotionRelief:0}]){
    a.update({...look,...settings})
    assert.equal(a.active,false)
    assert.equal(a.uniforms.skinMotionGain.value.w,0)
    assert.ok(a.reason)
    assert.equal(maps.uniforms.poseCount.value,0)
    a.update(look)
    assert.equal(a.active,true)
  }
  for(const amount of [1,.5,0,.5,1]){
    a.frame([amount])
    assert.equal(a.uniforms.motionUpperL.value.x,amount)
    assert.equal(maps.uniforms.poseCount.value,Number(amount>0))
    assert.equal(b.uniforms.motionUpperR.value.w,.25)
  }
  a.frame(null)
  assert.equal(a.active,false)
  assert.equal(maps.uniforms.poseCount.value,0)
  assert.deepEqual(a.uniforms.motionUpperL.value.toArray(),[0,0,0,0])
  a.frame([0,1],names,{...look,skinMotionProcedural:false})
  assert.equal(a.active,false)
  assert.match(a.reason,/No active/)
})

test('a capture suspends inspection of both figures without touching the pose',()=>{
  const figure=i=>({surface:{motion:{enabled:true},uniforms:{skinLight:{value:{z:i}},skinMotionView:{value:i}}}})
  const a=figure(3),b=figure(5)
  b.surface.overrides={pending:true}
  assert.throws(()=>suspendSkinInspection(a,b),/still loading/)
  assert.equal(a.surface.uniforms.skinMotionView.value,3)
  b.surface.overrides.pending=false
  const restore=suspendSkinInspection(a,b)
  assert.equal(a.surface.uniforms.skinLight.value.z,0)
  assert.equal(b.surface.uniforms.skinMotionView.value,0)
  restore()
  assert.equal(a.surface.uniforms.skinMotionView.value,3)
  assert.equal(b.surface.uniforms.skinLight.value.z,5)
})

// A synthetic, planar patch of neutral tissue. Read the real material function
// back as floats to catch inverted slopes and changes to unrelated channels.
test('GPU folds stay registered, asymmetric and independent of inspection',async()=>{
  const browser=await chromium.launch({channel:'chrome',headless:true,args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const result=await page.evaluate(source=>{
      const canvas=document.createElement('canvas')
      const gl=canvas.getContext('webgl2')
      if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Floating point render target required')
      const program=gl.createProgram()
      function compile(type,text){
        const shader=gl.createShader(type)
        gl.shaderSource(shader,text)
        gl.compileShader(shader)
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
        gl.attachShader(program,shader)
      }
      compile(gl.VERTEX_SHADER,`#version 300 es
        out vec4 vFeatures,vShade,vFootField,vFootVein,vFootStyle,vFootRelief;
        out vec3 vForm,vPigment,vLipBand;
        centroid out vec3 vOptics;
        out vec2 vTileUV,vNativeUV,vCut;
        void main(){
          vFeatures=vec4(0.);
          gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
        }`)
      compile(gl.FRAGMENT_SHADER,source)
      gl.linkProgram(program)
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
      gl.useProgram(program)
      const target=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,target)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,4,4)
      gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer())
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,target,0)
      gl.viewport(0,0,4,4)
      const u=id=>gl.getUniformLocation(program,id)
      // Five constant layers exercise absolute/delta RGB and normal
      // decoding, vertical convention, masks and the artist-only switch.
      gl.bindTexture(gl.TEXTURE_2D_ARRAY,gl.createTexture())
      const bytes=new Uint8Array([
        137,137,137,255, 96,96,96,255, 128,160,255,255, 128,96,255,255, 0,0,0,255
      ])
      gl.texImage3D(gl.TEXTURE_2D_ARRAY,0,gl.RGBA8,1,1,5,0,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      gl.texParameteri(gl.TEXTURE_2D_ARRAY,gl.TEXTURE_MIN_FILTER,gl.NEAREST)
      gl.uniform1f(u('poseGrid'),1)
      const read=({x=17,y=39.5,raise=1,smile=0,squint=0,view=0,color=1,relief=1,mm=.2,
        charts,mode=1,procedural=charts?0:1,lines=0}={})=>{
        gl.uniform3f(u('testPoint'),x,y,mm)
        gl.uniform4f(u('skinPoreOffset'),0,0,0,1)
        gl.uniform4f(u('skinSpecks'),0,1,0,0)
        gl.uniform4f(u('skinRelief'),1,lines,0,1)
        gl.uniform1i(u('poseCount'),charts?1:0)
        if(charts){
          gl.uniform4fv(u('poseLayers[0]'),charts)
          gl.uniform4f(u('poseBlend[0]'),raise,0,charts[0]===1?1:0,mode)
        }
        gl.uniform4f(u('skinMotionGain'),color,relief,procedural,raise||smile||squint?1:0)
        gl.uniform4f(u('motionUpperL'),raise,0,squint,smile)
        gl.uniform4f(u('motionLowerL'),0,0,0,smile*squint)
        gl.uniform1i(u('skinMotionView'),view)
        gl.drawArrays(gl.TRIANGLES,0,3)
        const pixel=new Float32Array(4)
        gl.readPixels(1,1,1,1,gl.RGBA,gl.FLOAT,pixel)
        if(gl.getError())throw Error('Motion readback failed')
        return Array.from(pixel,x=>x===0?0:x)
      }
      const cheek={x:43,y:-11.4,raise:0,smile:1,view:6}
      return {active:read(),half:read({raise:.5}),right:read({x:-17}),neck:read({y:-151}),
        opposite:read({y:38.5}),rest:read({raise:0}),isolate:read({raise:0,view:2}),
        color:read({relief:0}),relief:read({color:0}),combined:read({...cheek,squint:1}),
        smile:read(cheek),far:read({mm:5}),inspect:read({view:2}),again:read(),
        mature:read({raise:0,lines:1}),matureHalf:read({raise:0,lines:.5}),
        matureDiagnostic:read({raise:0,lines:1,view:2}),matureMoved:read({raise:1,lines:1}),
        colorChart:read({charts:[0,-1,-1,0]}),normalChart:read({charts:[-1,2,-1,0]}),
        full:read({charts:[0,2,-1,0]}),delta:read({charts:[1,2,-1,0],mode:2}),
        inverted:read({charts:[0,3,-1,0],mode:-1}),hidden:read({charts:[0,2,4,0]}),
        mirror:read({charts:[0,2,-1,0],x:-17}),
        gated:read({charts:[-1,-1,4,0],procedural:1}),reveal:read({charts:[0,2,4,1]}),
        extreme:read({x:25,y:-46.5,smile:1,squint:1,color:2,relief:2})}
    },`#version 300 es
      precision highp float;
      precision highp int;
      #define varying in
      #define texture2D texture
      uniform mat4 viewMatrix;
      uniform vec3 cameraPosition;
      uniform vec3 testPoint;
      out vec4 result;
      ${ShaderChunk.common}
      ${ShaderChunk.colorspace_pars_fragment}
      ${fabricGLSL}
      void main(){
        SkinSample tissue;
        tissue.pigment=vec3(.5);
        tissue.rough=.45;
        tissue.oil=.3;
        tissue.variation=vec2(0.);
        tissue.relief.slope=vec3(0.);
        vec2 q=testPoint.xy+(gl_FragCoord.xy-1.5)*testPoint.z;
        SkinMotion m=moveSkin(tissue,vec3(q*.001+vec2(0.,1.6),.11));
        result=vec4(tissue.pigment.g-.5,-tissue.relief.slope.y,m.mask,m.inspect);
      }`)
    const {active,half,opposite,rest}=result
    assert.ok(active[0]<-.02&&Math.abs(active[1])>.05&&active[2]>.9)
    assert.ok(Math.abs(half[0])<Math.abs(active[0])&&Math.abs(half[1]*2-active[1])<1e-5)
    assert.ok(active[1]*opposite[1]<0)
    assert.deepEqual(rest,[0,0,0,0])
    assert.deepEqual(result.right,rest)
    assert.deepEqual(result.neck,rest)
    assert.deepEqual(result.isolate.slice(0,3),rest.slice(0,3))
    assert.ok(result.isolate[3]>.9)
    assert.equal(result.color[1],0)
    assert.equal(result.relief[0],0)
    assert.ok(result.combined[3]>.9&&result.smile[3]===0)
    assert.equal(result.far[1],0)
    assert.deepEqual(result.inspect.slice(0,3),active.slice(0,3))
    assert.deepEqual(result.again,active)
    assert.ok(result.mature[0]<result.matureHalf[0]&&result.matureHalf[0]<0)
    assert.ok(Math.abs(result.mature[1])>Math.abs(result.matureHalf[1]))
    assert.equal(result.mature[2],0)
    assert.deepEqual(result.mature.slice(0,3),result.matureDiagnostic.slice(0,3))
    assert.ok(result.matureMoved[0]<result.mature[0])
    assert.equal(result.colorChart[1],0)
    assert.equal(result.normalChart[0],0)
    assert.ok(result.colorChart[0]<-.24&&result.normalChart[1]>.25)
    assert.equal(result.full[0],result.colorChart[0])
    assert.equal(result.full[1],result.normalChart[1])
    assert.deepEqual(result.full,result.reveal)
    assert.ok(result.full.every((x,i)=>Math.abs(x-result.delta[i])<.004))
    assert.ok(result.full.every((x,i)=>Math.abs(x-result.inverted[i])<.00001))
    for(const sample of [result.hidden,result.mirror,result.gated])assert.deepEqual(sample,rest)
    assert.ok(result.extreme.every(Number.isFinite)&&Math.abs(result.extreme[1])<=1.25)
  }finally{await browser.close()}
})
