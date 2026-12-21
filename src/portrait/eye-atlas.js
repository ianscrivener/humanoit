// Local two-target bake. Albedo survives a glTF export, unlike view-dependent
// corneal reflections and the dynamic tear line in cornea.js.
import {irisNumber,materialConstants as mc,creatorEyesOn} from './creator-eyes.js'
import {irisFibres,fibreSize} from './iris-fibres.js'
import {shellSize,scleraMaps} from './sclera.js'
import {irisPalette,paletteWidth,paletteHeight} from './iris-palette.js'

const sources=new Map()
export const eyeTile=768
let baker
function request(name,build){
  let rec=sources.get(name)
  if(!rec){
    rec={};sources.set(name,rec)
    rec.load=build(name).then(value=>rec.value=value).catch(e=>{sources.delete(name);throw e})
  }
  return rec.load
}
const source=name=>sources.get(name)?.value
const patternId=eye=>irisNumber(eye.Iris.IrisPattern)
export function hasEyeMaps(pair){
  return !!(source('sclera')&&source(patternId(pair.EyeLeft))&&source(patternId(pair.EyeRight)))
}
export async function prepareEyeMaps(pair){
  if(!pair||typeof window==='undefined')return
  await Promise.all([request('sclera',scleraMaps),
    request(patternId(pair.EyeLeft),irisFibres),request(patternId(pair.EyeRight),irisFibres)])
  if(!baker||baker.lost())baker=makeBaker()
}
export const prepareLookEyes=look=>creatorEyesOn(look)?prepareEyeMaps(look.creatorEyes):null

const vertex=`#version 300 es
void main(){
 vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));
 gl_Position=vec4(2.*p-1.,0.,1.);
}`
const fragment=`#version 300 es
precision highp float;
uniform sampler2D picker,mask,normalMap,base,veins;
uniform vec4 uvColors,ring,iris,pupil,sclera;
uniform vec3 shade,globalTint,ringTint,limbusTint,scleraTint,transmissionTint;
uniform vec2 centre;
uniform float reliefStrength;
uniform bool fidelity;
layout(location=0) out vec4 pigment;
layout(location=1) out vec4 normals;
mat2 rotate(float turn){
 float a=turn*6.283185307179586;
 return mat2(cos(a),sin(a),-sin(a),cos(a));
}
float circle(float d,float size,float feather,float mid){
 return 1.-smoothstep(size-mid*feather,size+(1.-mid)*feather,d);
}
vec3 paint(vec2 uv,float detail){
 vec2 variation=vec2(${mc['Iris Color Hue Variation']},-${mc['Iris Color Value Variation']});
 vec3 a=texture(picker,uv+variation).rgb;
 vec3 b=texture(picker,uv).rgb;
 vec3 c=texture(picker,uv-variation).rgb;
 return mix(mix(a,b,min(detail*2.,1.)),c,max(0.,detail*2.-1.));
}
// MF_customIris. Red modulates both color axes, green carries shadow,
// blue drives radial coverage. The structural branch reverses the pair.
vec3 pigmentFibre(vec3 masks){
 vec3 a=paint(uvColors.xy,masks.r),b=paint(uvColors.zw,masks.r);
 vec2 lo=vec2(iris.x-max(iris.y,0.000001)),hi=vec2(iris.x+max(iris.y,0.000001));
 vec2 amount=smoothstep(lo,hi,1.-masks.br);
 vec3 color=mix(mix(b,a,amount.x),mix(a,b,amount.y),iris.z);
 color*=mix(vec3(1.),mix(shade,vec3(1.),masks.g),iris.w);
 float g=dot(color,vec3(.3,.59,.11));
 return max(vec3(0.),mix(vec3(g),color,ring.z))*globalTint;
}
vec3 encode(vec3 c){
 c=max(vec3(0.),c);
 return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(vec3(.0031308),c));
}
void main(){
 vec2 q=(gl_FragCoord.xy/${eyeTile}.-.5)*26.18-centre;
 q.y=-q.y;
 float lengthMM=length(q);
 vec2 axis=q/max(lengthMM,.00001);
 // Convert millimetres in the fitted Three eye to the authored UV extent.
 float dist=lengthMM*(.165/6.04),size=pupil.z;
 float s=dist/size;
 // MF_pupilScale with zero shift. The ring stays at radius .5.
 float r=.5*(1.-clamp((1.-s)*pupil.x,0.,1.));
 mat2 spin=rotate(ring.w);
 // At a soft limbus continue the last intact fibers into the blend.
 // Sampling the empty part of the pattern forms a black contour.
 vec2 p=.5+spin*axis*(fidelity?min(.497,r):r);
 vec4 masks=texture(mask,p);
 vec3 layer=texture(normalMap,p).rgb;
 vec3 color=pigmentFibre(masks.rgb);
 float edge=circle(r,size+(1.-ring.x),ring.y,.5);
 if(fidelity){
   // Anchor the outer ring to the limbus as the pupil dilates.
   float width=mix(.035,.26,(ring.x-.6)/.25);
   edge=circle(s,1.-width,2.*ring.y,.5);
 }
 color*=mix(ringTint,vec3(1.),edge);
 float hole=max(circle(r,.125,.02,.5),pupil.y*circle(r,.125,${mc['Pupil Feather Softness']},.2));
 // Soften either side of the same opening. Keep the half-coverage
 // radius fixed even at maximum feather.
 if(fidelity)hole=circle(r,.125,mix(.005,.062,pupil.y),.5);
 color*=1.-hole;
 vec2 shellUV=.5+rotate(sclera.x)*q*(.165/6.04);
 vec3 shell=texture(base,shellUV).rgb*scleraTint;
 shell*=mix(vec3(1.),transmissionTint,circle(dist,size,sclera.y,0.));
 float irritation=1.-circle(dist,fidelity ? .5-sclera.w : sclera.w,.15,.5);
 vec3 vascular=texture(veins,shellUV).rgb;
 shell*=mix(vec3(1.),vascular*vec3(1.,.7,.7),sclera.z*irritation);
 float limbus=circle(dist,size,pupil.w,.5);
 float boundary=limbus*(1.-circle(dist,size-.055,.055,.5));
 shell*=mix(vec3(1.),limbusTint,boundary);
 vec3 rgb=mix(shell,color,limbus);
 float relief=(layer.b-.5)*limbus*(1.-hole)*reliefStrength;
 pigment=vec4(encode(rgb),.5+relief);
 vec2 norm=transpose(spin)*(layer.rg*2.-1.);
 normals=vec4(.5+vec2(norm.x,-norm.y)*.5*limbus*(1.-hole)*reliefStrength,.5,1.);
}`
function makeBaker(){
  const target=typeof OffscreenCanvas==='function'?new OffscreenCanvas(eyeTile,eyeTile):document.createElement('canvas')
  target.width=target.height=eyeTile
  const gl=target.getContext('webgl2',{alpha:false,depth:false,antialias:false,preserveDrawingBuffer:false})
  if(!gl)throw Error('The Creator eye material requires WebGL 2.')
  function shader(type,source){
    const s=gl.createShader(type)
    gl.shaderSource(s,source);gl.compileShader(s)
    if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s))
    return s
  }
  const program=gl.createProgram()
  for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
    const stage=shader(type,src);gl.attachShader(program,stage);gl.deleteShader(stage)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  gl.disable(gl.DITHER)
  const slots=new Map(),uniform=name=>{
    if(!slots.has(name))slots.set(name,gl.getUniformLocation(program,name))
    return slots.get(name)
  }
  const framebuffer=gl.createFramebuffer()
  gl.bindFramebuffer(gl.FRAMEBUFFER,framebuffer)
  const attachments=[gl.COLOR_ATTACHMENT0,gl.COLOR_ATTACHMENT1]
  for(const slot of attachments){
    const t=gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D,t)
    gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,eyeTile,eyeTile)
    gl.framebufferTexture2D(gl.FRAMEBUFFER,slot,gl.TEXTURE_2D,t,0)
  }
  gl.drawBuffers(attachments)
  if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('Eye material framebuffer unavailable.')
  const cache=new Map()
  function bind(id,key,name,type,data,w=1024,h=1024,wrap=gl.CLAMP_TO_EDGE){
    gl.activeTexture(gl.TEXTURE0+id)
    const first=!cache.has(key)
    if(first)cache.set(key,gl.createTexture())
    const texture=cache.get(key)
    gl.bindTexture(gl.TEXTURE_2D,texture)
    if(first){
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,wrap)
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,wrap)
      const rgba=type===gl.RGBA8||type===gl.SRGB8_ALPHA8
      gl.texImage2D(gl.TEXTURE_2D,0,type,w,h,0,rgba?gl.RGBA:gl.RGB,gl.UNSIGNED_BYTE,data)
    }
    gl.uniform1i(uniform(name),id)
  }
  bind(0,'picker','picker',gl.SRGB8_ALPHA8,irisPalette(),paletteWidth,paletteHeight)
  const shell=source('sclera')
  bind(1,'sclera','base',gl.SRGB8,shell.base,shellSize,shellSize,gl.REPEAT)
  bind(2,'veins','veins',gl.SRGB8,shell.veins,shellSize,shellSize,gl.REPEAT)
  const u3=(key,val)=>gl.uniform3f(uniform(key),val[0],val[1],val[2])
  const u4=(key,a,b,c,d)=>gl.uniform4f(uniform(key),a,b,c,d)
  u3('shade',mc['Iris Shadow Details Color'])
  function bake(eye,centre,out,normals,tint,fidelity){
    const {Iris:i,Sclera:s,Pupil:p,Cornea:c}=eye
    const key=patternId(eye),pattern=source(key)
    if(!pattern)return false
    const split=4*fibreSize*fibreSize
    bind(3,key,'mask',gl.RGBA8,pattern.subarray(0,split),fibreSize,fibreSize)
    bind(4,key+'N','normalMap',gl.RGB8,pattern.subarray(split),fibreSize,fibreSize)
    gl.uniform2fv(uniform('centre'),centre)
    u4('uvColors',i.PrimaryColorU,i.PrimaryColorV,i.SecondaryColorU,i.SecondaryColorV)
    u4('ring',i.LimbalRingSize,i.LimbalRingSoftness,i.GlobalSaturation,i.IrisRotation)
    u4('iris',i.ColorBlend,i.ColorBlendSoftness,+(i.BlendMethod==='Structural'),i.ShadowDetails)
    u4('pupil',p.Dilation,p.Feather,c.Size,c.LimbusSoftness)
    u4('sclera',s.Rotation,s.TransmissionSpread,s.VascularityIntensity,s.VascularityCoverage)
    u3('globalTint',i.GlobalTint);u3('ringTint',i.LimbalRingColor);u3('limbusTint',c.LimbusColor)
    gl.uniform1i(uniform('fidelity'),+fidelity)
    gl.uniform1f(uniform('reliefStrength'),fidelity?(i.Relief??1):1)
    u3('scleraTint',tint);u3('transmissionTint',s.TransmissionColor)
    gl.drawArrays(gl.TRIANGLES,0,3)
    for(const [j,buffer] of [out,normals].entries()){
      gl.readBuffer(attachments[j])
      gl.readPixels(0,0,eyeTile,eyeTile,gl.RGBA,gl.UNSIGNED_BYTE,buffer)
    }
    return true
  }
  return {bake,lost:()=>gl.isContextLost()}
}
export function bakeEye(eye,centre,data,normals,tint=eye.Sclera.bUseCustomTint?eye.Sclera.Tint:[1,1,1],fidelity=false){
  if(baker?.lost())baker=makeBaker()
  return !!baker?.bake(eye,centre,data,normals,tint,fidelity)
}
