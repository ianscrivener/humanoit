import * as T from 'three'
import {castField,castVertex,castFragment} from './fiber-cast.js'
import {fiberPoseGLSL} from './fiber-pose.js'

// 68 z slices in 17 columns, four rows per channel. Empty guard voxels
// around the volume allow bilinear filtering inside each slice.
const columns=17,rows=4
export const atlasSampler=`
#ifdef FIBER_ATLAS
  uniform highp sampler2D fiberField;
  vec4 fiberSlice(vec2 uv,float z,float channel){
    vec2 tile=vec2(mod(z,${columns}.),floor(z/${columns}.)+${rows}.*channel);
    return textureLod(fiberField,(tile+uv)/vec2(${columns}.,${2*rows}.),0.);
  }
  vec4 fiberAtlas(vec3 p,float channel){
    if(any(greaterThan(abs(p-.5),vec3(.5))))return vec4(0.);
    float z=clamp(p.z*${columns*rows}.-.5,0.,${columns*rows-1}.);
    return mix(fiberSlice(p.xy,floor(z),channel),fiberSlice(p.xy,ceil(z),channel),fract(z));
  }
#else
  uniform highp sampler3D fiberField;
#endif
`

// A pair of 2x2 points per midpoint, one on each adjacent slice.
// Collect extinction, visible vellus area and pigment times area. Resolve
// only after all layers have contributed, before the skin interpolates.
const stationInputs=`
uniform highp sampler2D tint;
uniform vec3 grid,base;
uniform float scale,widthScale,strength,transfer;
uniform int samples;
uniform mat4 local;

ivec2 address(int i){return ivec2(i%1024,i/1024);}
#ifdef FIBER_CPU_STATIONS
  uniform highp sampler2D stations;
  vec4 fiberStation(int i){return texelFetch(stations,address(i),0);}
#endif
`
const splat=`
uniform bool vellus;
out vec2 center;
out vec2 depth;
out vec4 film;
void main(){
  gl_Position=vec4(2.,2.,0.,1.);
  gl_PointSize=2.;
  int id=gl_VertexID/2;
  int i=1+id/samples;
  vec4 color=texelFetch(tint,address(i),0);
  if(color.a<0.)return;
  vec4 a=fiberStation(i-1),b=fiberStation(i);
  vec3 start=((local*vec4(a.xyz,1.)).xyz-base)*scale;
  vec3 delta=mat3(local)*(b.xyz-a.xyz)*scale;
  float len=length(delta);
  int steps=clamp(int(ceil(len)),1,samples);
  int stepId=id%samples;
  if(stepId>=steps)return;
  vec3 p=start+delta*((float(stepId)+.5)/float(steps));
  if(any(lessThan(p,vec3(1.)))||any(greaterThanEqual(p,grid-2.)))return;
  float prev=texelFetch(tint,address(i-1),0).a;
  float area=.5*(a.w*(prev<0.?-prev-1.:prev)+b.w*color.a)*widthScale*len/float(steps);
  int side=gl_VertexID%2;
  area*=side==0?1.-fract(p.z):fract(p.z);
  if(area<=0.)return;
  depth=vec2(area*strength*max(.28,1.-dot(color.rgb,vec3(.22,.43,.07))),vellus?area:0.);
  film=vec4(color.rgb,1.)*(area*transfer);
  float z=floor(p.z)+float(side);
  vec2 tile=vec2(mod(z,${columns}.),floor(z/${columns}.))*grid.xy;
  center=tile+p.xy+.5;
  gl_Position=vec4(2.*(tile+floor(p.xy)+1.)/(grid.xy*vec2(${columns}.,${rows}.))-1.,0.,1.);
}
`
const scatter=`
in vec2 center;
in vec2 depth;
in vec4 film;
layout(location=0) out vec4 extinction;
layout(location=1) out vec4 pigment;
void main(){
  vec2 q=max(vec2(0.),1.-abs(gl_FragCoord.xy-center));
  extinction=vec4(depth*q.x*q.y,0.,0.);
  pigment=film*q.x*q.y;
}
`
const resolve=`
uniform highp sampler2D optical,pigment;
out vec4 value;
void main(){
  ivec2 pixel=ivec2(gl_FragCoord.xy);
  int height=textureSize(optical,0).y;
  if(pixel.y>=height){
    value=texelFetch(optical,pixel-ivec2(0,height),0);
    // Preserve tiny fractional areas through the 8-bit resolve.
    value.g=sqrt(value.g);
  }else{
    vec4 p=texelFetch(pigment,pixel,0);
    float alpha=min(255.,floor(192.*p.a+.5))/255.;
    value=vec4(sqrt(min(vec3(1.),p.rgb/max(1.e-8,p.a))),1.)*alpha;
  }
}
`

function table(count){
  return new T.DataTexture(new Float32Array(4096*Math.ceil(count/1024)),1024,Math.ceil(count/1024),T.RGBAFormat,T.FloatType)
}

function layerPass(mesh,state,grid,base,scale){
  const {geometry}=mesh,{color,uv}=geometry.attributes,count=color.count/2
  const pose=state.pose,tint=table(count),stations=pose?null:table(count)
  const uniforms={
    ...pose?.uniforms,tint:{value:tint},stations:{value:stations},grid:{value:grid},base:{value:base},
    scale:{value:scale},widthScale:{value:0},strength:{value:0},transfer:{value:0},samples:{value:1},vellus:{value:false},
    local:{value:new T.Matrix4()}
  }
  const inputs='precision highp float;\n'+(pose?pose.glsl??fiberPoseGLSL:'#define FIBER_CPU_STATIONS\n')+stationInputs
  const options={
    uniforms,glslVersion:T.GLSL3,depthTest:false,depthWrite:false,transparent:true,
    blending:T.CustomBlending,blendSrc:T.OneFactor,blendDst:T.OneFactor,
  }
  const mat=new T.RawShaderMaterial({
    ...options,vertexShader:inputs+splat,
    fragmentShader:'precision highp float;\n'+scatter
  })
  const points=new T.Points(new T.BufferGeometry(),mat)
  let colorVersion=-1,frame=-1,stride=0
  function draw(renderer,camera){
    if(colorVersion!==color.version){
      const data=tint.image.data
      for(let i=0;i<count;i++){
        const j=4*i,k=8*i
        data[j]=color.array[k]
        data[j+1]=color.array[k+1]
        data[j+2]=color.array[k+2]
        // A negative alpha tags roots without sacrificing their width.
        data[j+3]=uv.array[j+1]>0?color.array[k+3]:-1-color.array[k+3]
      }
      tint.needsUpdate=true
      colorVersion=color.version
    }
    if(!pose&&frame!==geometry.attributes.fiberTangent.version){
      const {points:p,widths}=state
      let max=0
      for(let i=0;i<count;i++){
        const j=3*i,k=4*i,data=stations.image.data
        data[k]=p[j];data[k+1]=p[j+1];data[k+2]=p[j+2];data[k+3]=widths[i]
        if(uv.array[k+1]>0)max=Math.max(max,(p[j]-p[j-3])**2+(p[j+1]-p[j-2])**2+(p[j+2]-p[j-1])**2)
      }
      stride=Math.sqrt(max)
      stations.needsUpdate=true
      frame=geometry.attributes.fiberTangent.version
    }
    const local=uniforms.local.value.identity()
    if(state.local)local.copy(state.local)
    const unit=scale*local.getMaxScaleOnAxis()
    uniforms.widthScale.value=unit*mesh.material.opacity
    uniforms.strength.value=state.fiberRoot.value
    uniforms.transfer.value=state.transfer
    uniforms.vellus.value=mesh.userData.fiberLayer==='fuzz'&&!state.fiberShadowOnly.value
    const steps=uniforms.samples.value=Math.max(1,Math.min(48,Math.ceil((pose?.maxStep??stride)*unit)))
    points.geometry.setDrawRange(0,2*steps*(count-1))
    renderer.renderBufferDirect(camera,null,points.geometry,mat,points,null)
  }
  let strips
  function cast(renderer,camera,matrix){
    if(!uniforms.strength.value)return
    if(!strips){
      uniforms.toCast={value:matrix}
      const material=new T.RawShaderMaterial({...options,side:T.DoubleSide,forceSinglePass:true,
        vertexShader:inputs+castVertex,fragmentShader:'precision highp float;\n'+castFragment})
      strips=new T.Mesh(new T.BufferGeometry(),material)
      strips.geometry.setDrawRange(0,6*(count-1))
    }
    renderer.renderBufferDirect(camera,null,strips.geometry,strips.material,strips,null)
  }
  return {geometry,pose,draw,cast,dispose(){
    strips?.material.dispose();strips?.geometry.dispose()
    stations?.dispose();tint.dispose();mat.dispose();points.geometry.dispose()
  }}
}

export function supportsFiberAtlas(renderer){
  if(!renderer.isWebGLRenderer||renderer.capabilities.maxVertexTextures<4)return false
  if(!renderer.extensions.has('EXT_color_buffer_float')&&!renderer.extensions.has('EXT_color_buffer_half_float'))return false
  const gl=renderer.getContext()
  return gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1]>=2
}

export function fiberAtlas(renderer,grid,base,scale,getState){
  const w=grid.x*columns,h=grid.y*rows
  const accum=new T.WebGLRenderTarget(w,h,{type:T.HalfFloatType,depthBuffer:false,count:2})
  const output=new T.WebGLRenderTarget(w,h*2,{depthBuffer:false})
  output.texture.name='Facial fiber atlas'
  const resolveMat=new T.RawShaderMaterial({
    uniforms:{optical:{value:accum.textures[0]},pigment:{value:accum.textures[1]}},
    glslVersion:T.GLSL3,depthTest:false,depthWrite:false,
    vertexShader:`void main(){
      gl_Position=vec4(float(gl_VertexID%2)*4.-1.,float(gl_VertexID/2)*4.-1.,0.,1.);
    }`,
    fragmentShader:'precision highp float;\n'+resolve
  })
  const quad=new T.Mesh(new T.BufferGeometry(),resolveMat)
  quad.geometry.setDrawRange(0,3)
  const layers=new Map(),ordered=[],gl=renderer.getContext(),zero=new Float32Array(4)
  let checked=false,shadow
  function update(meshes,camera){
    shadow?.invalidate()
    const target=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel()
    try{
      renderer.setRenderTarget(accum)
      if(!checked&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)return null
      checked=true
      renderer.state.buffers.color.setMask(true)
      gl.clearBufferfv(gl.COLOR,0,zero)
      gl.clearBufferfv(gl.COLOR,1,zero)
      for(const [mesh,pass] of layers)if(!meshes.includes(mesh)||pass.geometry!==mesh.geometry||pass.pose!==getState(mesh).pose){
        pass.dispose()
        layers.delete(mesh)
      }
      // Half-float addition depends on draw order. Replacing one geometry
      // moves its pass to the end of the cache. Keep both shadow passes in
      // face traversal order so undo reproduces the same accumulated light.
      ordered.length=0
      for(const mesh of meshes){
        if(mesh.geometry.attributes.color.count>2048*renderer.capabilities.maxTextureSize)return null
        if(!layers.has(mesh))layers.set(mesh,layerPass(mesh,getState(mesh),grid,base,scale))
        const pass=layers.get(mesh)
        ordered.push(pass)
        pass.draw(renderer,camera)
      }
      renderer.setRenderTarget(output)
      renderer.renderBufferDirect(camera,null,quad.geometry,resolveMat,quad,null)
      return output.texture
    }finally{
      renderer.setRenderTarget(target,face,mip)
    }
  }
  function cast(camera,dir,viewToFiber,viewToCast){
    shadow??=castField(renderer)
    return shadow.draw(camera,ordered,dir,viewToFiber,viewToCast)
  }
  return {update,cast,dispose(){
    shadow?.dispose()
    for(const pass of layers.values())pass.dispose()
    accum.dispose();output.dispose();quad.geometry.dispose();resolveMat.dispose()
  }}
}
