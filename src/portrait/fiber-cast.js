import * as T from 'three'

// Each texel covers .25 mm. Depth uses millimetres relative to the
// middle of the face for half-float precision.
const resolution=1280,span=.32
const center=new T.Vector3(0,1.56,.084)
export const castSampler=`
uniform highp sampler2D fiberCastMap;
uniform mat4 viewToCast;
uniform float fiberCastMix;
float fiberCastDepth(vec3 receiver,vec2 offset,float biasMm){
  vec2 occlusion=textureLod(fiberCastMap,receiver.xy+offset,0.).rg;
  float separation=occlusion.y/max(1.e-7,occlusion.x)-receiver.z-biasMm;
  return occlusion.x*smoothstep(-.08,.24,separation);
}
float fiberCastVisibility(vec3 viewPosition,float biasMm){
  vec3 receiver=(viewToCast*vec4(viewPosition,1.)).xyz;
  if(any(greaterThan(abs(receiver.xy-.5),vec2(.499))))return 1.;
  float depth=fiberCastDepth(receiver,vec2(0.),biasMm);
  if(biasMm==0.){
    vec2 stepUV=vec2(.74/${resolution}.,0.);
    depth=.4*depth+.15*(fiberCastDepth(receiver,stepUV,0.)+fiberCastDepth(receiver,-stepUV,0.)
      +fiberCastDepth(receiver,stepUV.yx,0.)+fiberCastDepth(receiver,-stepUV.yx,0.));
  }
  return .22+.78*exp(-depth);
}
`

// Rasterize a short strip around each projected segment. Integrating the
// endpoints separately avoids lumps at shared stations. Accumulate linear
// optical mass and its first depth moment. A receiver in front of the
// mean blocker depth rejects its contribution.
export const castVertex=`
uniform mat4 toCast;
out vec2 edge;
flat out vec2 segmentDepth,segmentWidth;
flat out float reach;
void main(){
  gl_Position=vec4(2.,2.,0.,1.);
  int i=1+gl_VertexID/6;
  vec4 color=texelFetch(tint,address(i),0);
  if(color.a<0.)return;
  vec4 a=fiberStation(i-1),b=fiberStation(i);
  vec3 start=(toCast*local*vec4(a.xyz,1.)).xyz;
  vec3 end=(toCast*local*vec4(b.xyz,1.)).xyz;
  vec2 delta=(end.xy-start.xy)*${resolution}.;
  reach=length(delta);
  if(reach<.0001)return;
  vec2 axis=delta/reach;
  float prev=texelFetch(tint,address(i-1),0).a;
  segmentWidth=vec2(a.w*(prev<0.?-prev-1.:prev),b.w*color.a)
    *(${resolution/span}.*widthScale/scale)*strength*max(.28,1.-dot(color.rgb,vec3(.22,.43,.07)));
  segmentDepth=vec2(start.z,end.z);
  int id=gl_VertexID%6;
  edge=vec2(id==0||id==2||id==3?-1.:reach+1.,id==0||id==1||id==4?-1.5:1.5);
  vec2 uv=start.xy+(axis*edge.x+vec2(-axis.y,axis.x)*edge.y)/${resolution}.;
  gl_Position=vec4(2.*uv-1.,0.,1.);
}
`
export const castFragment=`
in vec2 edge;
flat in vec2 segmentDepth,segmentWidth;
flat in float reach;
out vec2 moment;
float tentIntegral(float x){
  float q=max(0.,1.-abs(x));
  return x<0.?.5*q*q:1.-.5*q*q;
}
void main(){
  float t=clamp(edge.x/reach,0.,1.);
  float coverage=tentIntegral(edge.x)-tentIntegral(edge.x-reach);
  // Quadratic B-spline across the shaft reduces shimmer as a subpixel
  // fiber moves between texel centers. The discrete weights sum to one.
  float r=abs(edge.y);
  float width=r<.5?.75-r*r:.5*(1.5-r)*(1.5-r);
  float mass=coverage*width*mix(segmentWidth.x,segmentWidth.y,t);
  moment=mass*vec2(1.,mix(segmentDepth.x,segmentDepth.y,t));
}
`

export function castProjection(dir,out){
  const x=new T.Vector3(0,1,0)
  if(Math.abs(dir.y)>.999)x.set(0,0,1)
  x.cross(dir).normalize()
  const y=new T.Vector3().crossVectors(dir,x)
  return out.set(x.x/span,x.y/span,x.z/span,.5-center.dot(x)/span,
    y.x/span,y.y/span,y.z/span,.5-center.dot(y)/span,
    dir.x*1000,dir.y*1000,dir.z*1000,-1000*center.dot(dir),0,0,0,1)
}

// Keep the light-space image across view changes. The base volume owns
// the station tables and invalidates this image when they change.
export function castField(renderer){
  const target=new T.WebGLRenderTarget(resolution,resolution,{format:T.RGFormat,type:T.HalfFloatType,depthBuffer:false})
  target.texture.name='Facial fiber key shadow'
  const gl=renderer.getContext(),direction=new T.Vector3(),matrix=new T.Matrix4(),zero=new Float32Array(4)
  let checked=false,supported=true
  function draw(camera,layers,dir,viewToFiber,viewToCast){
    if(!supported)return null
    if(!direction.equals(dir)){
      const old=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel()
      try{
        renderer.setRenderTarget(target)
        if(!checked&&gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE){
          supported=false
          return null
        }
        checked=true
        renderer.state.buffers.color.setMask(true)
        gl.clearBufferfv(gl.COLOR,0,zero)
        castProjection(dir,matrix)
        for(const pass of layers.values())pass.cast(renderer,camera,matrix)
        direction.copy(dir)
      }finally{
        renderer.setRenderTarget(old,face,mip)
      }
    }
    viewToCast.multiplyMatrices(matrix,viewToFiber)
    return target.texture
  }
  return {draw,invalidate(){direction.set(0,0,0)},dispose(){target.dispose()}}
}
