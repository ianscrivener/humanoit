import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {MeshStandardMaterial,ShaderChunk} from 'three'
import {createOverrides,faceScatterPass} from '../../src/studio/overrides.js'
import {fabricGLSL} from '../../src/studio/fabric.js'

test('diffuse scan normals require an active face map and change the material program only at zero',()=>{
  const overrides=createOverrides(),material=new MeshStandardMaterial(),version=material.version
  overrides.update({shade:'studio',textureOverrides:true,mapFaceScatter:100})
  assert.equal(overrides.uniforms.customFaceScatter.value,0)
  for(const value of [undefined,null,0,NaN])faceScatterPass(material,value)
  assert.equal(material.version,version)
  assert.equal(material.defines.FACE_SCATTER_MAP,undefined)
  for(const value of [.1,.5,1,.05])faceScatterPass(material,value)
  assert.equal(material.version,version+1)
  assert.equal(material.defines.FACE_SCATTER_MAP,1)
  faceScatterPass(material,0)
  assert.equal(material.version,version+2)
  assert.equal(material.defines.FACE_SCATTER_MAP,undefined)
  material.dispose()
  overrides.dispose()
})

// A broad, positive tangent Y tilt over alternating X slopes. A millimetre
// filter should retain the tilt and suppress the alternating component.
test('face diffusion reads the broad mip in physical units and preserves the surface and body normals',async()=>{
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const result=await page.evaluate(({vertex,fragment})=>{
      const gl=document.createElement('canvas').getContext('webgl2')
      if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Float render target required')
      const output=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,output)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,64,32)
      gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer())
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,output,0)
      gl.viewport(0,0,64,32)
      const target=gl.TEXTURE_2D_ARRAY,bytes=new Uint8Array(64*32*4)
      for(let i=0;i<64*32;i++)bytes.set([i%2?72:184,160,237,255],4*i)
      gl.bindTexture(target,gl.createTexture())
      gl.texImage3D(target,0,gl.RGBA8,64,32,1,0,gl.RGBA,gl.UNSIGNED_BYTE,bytes)
      gl.generateMipmap(target)
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
      function trial(active){
        const p=gl.createProgram()
        for(const [type,source] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
          const s=gl.createShader(type)
          gl.shaderSource(s,source.replace('// option',active?'#define FACE_SCATTER_MAP':''))
          gl.compileShader(s)
          if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
          gl.attachShader(p,s)
        }
        gl.linkProgram(p)
        if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p))
        gl.useProgram(p)
        const u=name=>gl.getUniformLocation(p,name)
        gl.uniform1i(u('customAlbedo'),1)
        gl.uniform4f(u('customBody'),0,1,0,0)
        function read({x=12,amount=1,normal=1,green=1,skin=1,mm=.1}={}){
          gl.uniform4f(u('customFace'),0,normal,0,0)
          gl.uniform1f(u('customFaceScatter'),amount)
          gl.uniform1f(u('customGreen'),green)
          gl.uniform1f(u('testSkin'),skin)
          gl.uniform1f(u('pixelMm'),mm)
          gl.drawArrays(gl.TRIANGLES,0,3)
          const a=new Float32Array(4)
          gl.readPixels(x,16,1,1,gl.RGBA,gl.FLOAT,a)
          if(gl.getError())throw Error('Normal readback failed')
          return Array.from(a)
        }
        return {enabled:!!u('customFaceScatter'),on:read(),off:read({amount:0}),half:read({amount:.5}),
          weak:read({normal:.5}),down:read({green:-1}),body:read({x:44}),covered:read({skin:0}),
          inactive:read({normal:0}),degenerate:read({mm:0}),adjacent:read({x:13})}
      }
      return [trial(false),trial(true)]
    },{vertex:`#version 300 es
      out vec4 vFeatures,vShade,vFootField,vFootVein,vFootStyle,vFootRelief;
      out vec3 vForm,vPigment,vLipBand;
      centroid out vec3 vOptics;
      out vec2 vTileUV,vNativeUV,vCut;
      void main(){
        gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
        vTileUV=.5+.5*gl_Position.xy;
      }`,fragment:`#version 300 es
      // option
      precision highp float;
      precision highp int;
      #define varying in
      #define texture2D texture
      uniform mat4 viewMatrix;
      uniform vec3 cameraPosition;
      uniform float testSkin,pixelMm;
      out vec4 result;
      ${ShaderChunk.common}
      ${ShaderChunk.colorspace_pars_fragment}
      ${fabricGLSL}
      void main(){
        vec3 color=vec3(0.);
        float roughness=0.,cavity=0.,ao=0.;
        CustomChannels c=applyMaps(color,roughness,cavity,ao);
        vec3 n=vec3(0.,0.,1.);
        vec3 direct=mapNormal(vec3(pixelMm*.001,0.,0.),vec3(0.,pixelMm*.001,0.),n,n,c,testSkin,0.);
        result=vec4(direct.xy,0.,0.);
        #ifdef FACE_SCATTER_MAP
          result.zw=faceScatterDelta.xy;
        #endif
      }`})
    const [plain,scan]=result
    assert.equal(plain.enabled,false)
    assert.equal(scan.enabled,true)
    assert.deepEqual(plain.on,scan.off)
    assert.deepEqual(plain.on.slice(0,2),scan.on.slice(0,2))
    assert.ok(scan.on[0]>.35&&scan.adjacent[0]<-.35)
    assert.ok(Math.abs(scan.on[2])<.01&&Math.abs(scan.adjacent[2])<.01)
    assert.ok(scan.on[3]>.25&&scan.on[3]<.32)
    assert.ok(Math.abs(scan.down[3]+scan.on[3])<.001)
    assert.ok(Math.abs(2*scan.half[3]-scan.on[3])<.01)
    assert.ok(Math.abs(scan.half[3]-scan.weak[3])<.001)
    for(const key of ['off','body','covered','degenerate','inactive'])
      assert.ok(scan[key].slice(2).every(x=>x===0),key)
  }finally{await browser.close()}
})
