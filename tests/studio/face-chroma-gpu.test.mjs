import test from 'node:test'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {ShaderChunk} from 'three'
import {packFaceChroma} from '../../src/skin/face-chroma.js'
import {fabricGLSL} from '../../src/studio/fabric.js'

const Y=([r,g,b])=>.2126*r+.7152*g+.0722*b
const near=(a,b)=>assert.ok(Math.abs(a-b)<3e-6,`${a} != ${b}`)

// Run the production GLSL against synthetic color codes. Each half of
// the target is one tile. The first two columns share a filtered boundary.
test('face and lip pigment preserve linear luminance at every strength and body rays stay untouched',async()=>{
  const data=new Uint8Array(4*4*4)
  for(let y=0;y<4;y++)for(let x=0;x<4;x++)
    data.set(y<2?x<2?[208,48,128,255]:[1,255,0,255]:[1,255,255,255],4*(y*4+x))
  const browser=await chromium.launch({channel:'chrome',args:['--enable-unsafe-swiftshader']})
  try{
    const page=await browser.newPage()
    const samples=await page.evaluate(({vertex,fragment,bytes})=>{
      const gl=document.createElement('canvas').getContext('webgl2')
      if(!gl.getExtension('EXT_color_buffer_float'))throw Error('Float target required')
      const out=gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D,out)
      gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA32F,8,4)
      gl.bindFramebuffer(gl.FRAMEBUFFER,gl.createFramebuffer())
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,out,0)
      gl.viewport(0,0,8,4)
      const target=gl.TEXTURE_2D_ARRAY
      gl.bindTexture(target,gl.createTexture())
      gl.texImage3D(target,0,gl.RGBA8,4,4,1,0,gl.RGBA,gl.UNSIGNED_BYTE,new Uint8Array(bytes))
      gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      const program=gl.createProgram()
      for(const [type,text] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
        const shader=gl.createShader(type)
        gl.shaderSource(shader,text)
        gl.compileShader(shader)
        if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
        gl.attachShader(program,shader)
      }
      gl.linkProgram(program)
      if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
      gl.useProgram(program)
      const uniform=name=>gl.getUniformLocation(program,name)
      gl.uniform1i(uniform('customLayers'),0)
      function read(pigment,{x=0,y=3,gain=1,offset=0,probe=[0,0]}={}){
        gl.uniform3fv(uniform('testColor'),pigment)
        gl.uniform1f(uniform('testOffset'),offset)
        gl.uniform2f(uniform('customFaceChroma'),0,gain)
        gl.uniform2fv(uniform('faceChromaProbe'),probe)
        gl.drawArrays(gl.TRIANGLES,0,3)
        const value=new Float32Array(4)
        gl.readPixels(x,y,1,1,gl.RGBA,gl.FLOAT,value)
        if(gl.getError())throw Error('Face chroma readback failed')
        return Array.from(value.slice(0,3))
      }
      return [[.42,.24,.17],[.35,.073,.084]].map(color=>({
        color,off:read(color,{gain:0}),top:read(color),half:read(color,{gain:.5}),
        lower:read(color,{y:0}),edge:read(color,{x:1,offset:1/16}),empty:read(color,{x:3}),
        body:read(color,{x:6,probe:[.08,-.04]}),probe:read(color,{probe:[.08,-.04]})
      }))
    },{bytes:[...packFaceChroma(data)],vertex:`#version 300 es
      out vec4 vFeatures,vShade,vFootField,vFootVein,vFootStyle,vFootRelief;
      out vec3 vForm,vPigment,vLipBand;
      centroid out vec3 vOptics;
      out vec2 vTileUV,vNativeUV,vCut;
      uniform float testOffset;
      void main(){
        gl_Position=vec4(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.,0.,1.);
        vTileUV=.5+.5*gl_Position.xy+vec2(testOffset,0.);
      }`,fragment:`#version 300 es
      precision highp float;
      precision highp int;
      #define FACE_CHROMA_MAP
      #define FACE_CHROMA_PROBE
      #define varying in
      #define texture2D texture
      uniform mat4 viewMatrix;
      uniform vec3 cameraPosition,testColor;
      out vec4 result;
      ${ShaderChunk.common}
      ${ShaderChunk.colorspace_pars_fragment}
      ${fabricGLSL}
      void main(){result=vec4(correctedFaceChroma(testColor),1.);}`})
    for(const {color,...q} of samples){
      for(const value of Object.values(q))near(Y(value),Y(color))
      assert.deepEqual(q.off,q.empty)
      assert.deepEqual(q.off,q.body)
      const delta=80*.35/127*128/255
      for(const [name,r,b] of [['top',delta,-delta],['half',delta/2,-delta/2],
        ['edge',delta/2,-delta/2],['lower',-.35,.35],['probe',delta+.08,-delta-.04]]){
        near(Math.log(q[name][0]/q[name][1])-Math.log(color[0]/color[1]),r)
        near(Math.log(q[name][2]/q[name][1])-Math.log(color[2]/color[1]),b)
      }
    }
  }finally{await browser.close()}
})
