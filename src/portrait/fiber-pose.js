import * as T from 'three'

// One binding per root, one pair of texels per curve station. Only the
// welded skin and one clearance sample per triangle change during playback.
// The volume pass evaluates this same function, without a GPU readback.
export const poseTablesGLSL=`
uniform highp sampler2D groomSkin,groomBindings,groomPath;
uniform int groomStride;
uniform float groomScale,groomMark;
vec4 groomRead(highp sampler2D table, int i){
  int w=textureSize(table,0).x;
  return texelFetch(table,ivec2(i%w,i/w),0);
}
`
export const fiberPoseGLSL=poseTablesGLSL+`
mat3 groomFrame(int root,out vec3 p,out float rise){
  vec4 tri=groomRead(groomBindings,3*root);
  vec4 uvFlow=groomRead(groomBindings,3*root+1);
  vec3 a=groomRead(groomSkin,int(tri.x)).xyz;
  vec3 e=groomRead(groomSkin,int(tri.y)).xyz-a;
  vec3 f=groomRead(groomSkin,int(tri.z)).xyz-a;
  rise=groomRead(groomSkin,int(tri.w)).w;
  p=a+e*uvFlow.x+f*uvFlow.y;
  vec3 n=cross(e,f);
  n=dot(n,n)<1.e-24?vec3(0.,0.,1.):normalize(n);
  vec3 t=e*uvFlow.z+f*uvFlow.w;
  if(dot(t,t)<1.e-16)t=vec3(0.,-1.,0.)+n*n.y;
  t*=inversesqrt(max(dot(t,t),1.e-30));
  return mat3(t,cross(n,t),n);
}
vec4 groomStation(int station,out vec3 n,out vec4 tangent){
  int root=station/groomStride;
  vec3 p;
  float rise;
  mat3 basis=groomFrame(root,p,rise);
  n=basis[2];
  vec3 lift=groomRead(groomBindings,3*root+2).xyz;
  vec4 path=groomRead(groomPath,2*station);
  vec3 axis=groomRead(groomPath,2*station+1).xyz;
  rise*=lift.y;
  // Only paths entering the skin cone require per-segment work. The
  // centerline and tangent are shared by lighting, shadows and playback.
  if(rise>lift.x){
    int first=root*groomStride;
    vec3 prev=vec3(0.),corr=vec3(0.),t=vec3(0.);
    for(int j=1;j<groomStride&&first+j<=station+1;j++){
      vec3 pos=groomRead(groomPath,2*(first+j)).xyz;
      vec3 edge=pos-prev;
      float delta=rise*lift.z*float(j)-pos.z-corr.z;
      if(delta>0.){
        float q=sqrt(max(0.,1.-delta*(2.*edge.z+delta)/max(1.e-24,dot(edge.xy,edge.xy))))-1.;
        vec3 adjust=vec3(q*edge.xy,delta);
        corr+=adjust;
        edge+=adjust;
      }
      if(first+j==station)path.xyz+=corr;
      if(first+j>=station)t+=edge;
      prev=pos;
    }
    if(dot(t,t)>1.e-20)axis=normalize(t);
  }
  vec3 offset=basis*path.xyz*groomScale;
  tangent=vec4(basis*axis,max(abs(dot(offset,n)),.07*length(offset)));
  return vec4(p+offset,path.w*groomScale);
}
vec4 fiberStation(int station){
  vec3 n;
  vec4 tangent;
  return groomStation(station,n,tangent);
}
`

export const poseRibbon=`
  vec3 objectNormal;
  vec4 fiberTangent;
  int station=gl_VertexID/2;
  vec4 center=groomStation(station,objectNormal,fiberTangent);
  float stationSpan=groomRead(groomPath,2*station+1).w*groomScale;
  vec4 fiberOffset=vec4(.5*center.w*normalize(fiberTangent.xyz+vec3(1.e-25)),stationSpan);
`

export const poseMark=`
  vec3 p;
  float rise;
  mat3 basis=groomFrame(gl_VertexID/4,p,rise);
  vec3 contact=p+(basis[0]*disk.y+basis[1]*disk.x)*groomScale*groomMark;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(contact,1.);
`

export function poseTable(size){
  const w=Math.min(2048,Math.max(1,size)),h=Math.max(1,Math.ceil(size/w))
  const t=new T.DataTexture(new Float32Array(4*w*h),w,h,T.RGBAFormat,T.FloatType)
  t.needsUpdate=true
  return t
}

export function gpuPose(state,lighting,longest,clearance,sync){
  const {all,path,ids,coords,segments}=state
  const count=path.length/6
  if(typeof WebGL2RenderingContext==='undefined'||!all.length||Math.max(3*all.length,2*count)>2048**2)return
  const triangles=[],index=new Int32Array(coords.length/3)
  ids.forEach((j,i)=>{index[j/3]=i})
  const bindings=poseTable(all.length*3),stations=poseTable(count*2)
  const b=bindings.image.data,a=stations.image.data,stride=segments+1
  let prev
  for(let i=0;i<all.length;i++){
    const r=all[i],k=12*i
    if(!prev||r.j!==prev.j||r.k!==prev.k||r.l!==prev.l)triangles.push(prev=r)
    b[k]=index[r.j/3];b[k+1]=index[r.k/3];b[k+2]=index[r.l/3];b[k+3]=triangles.length-1
    b[k+4]=r.u;b[k+5]=r.v;b[k+6]=r.flow.e;b[k+7]=r.flow.f
    if(!r.reach)continue
    b[k+8]=r.minRise
    b[k+9]=r.clearance
    b[k+10]=.001*r.reach/segments
  }
  for(let i=0;i<count;i++){
    const j=i*6,k=i*8,t=i%stride
    const l=t===0?j:j-6,r=t===segments?j:j+6
    const x=path[r]-path[l],y=path[r+1]-path[l+1],z=path[r+2]-path[l+2]
    const len=Math.sqrt(x*x+y*y+z*z),inv=len>1e-10?1/len:0
    a[k]=path[j];a[k+1]=path[j+1];a[k+2]=path[j+2];a[k+3]=path[j+5]
    a[k+4]=x*inv;a[k+5]=inv?y*inv:1;a[k+6]=z*inv;a[k+7]=len*segments*6/(r-l)
  }
  const skin=poseTable(Math.max(ids.length,triangles.length)),out=skin.image.data
  const box=new T.Box3(),p=new T.Vector3(),e=new T.Vector3(),f=new T.Vector3(),n=new T.Vector3()
  const pose=bindPose(state,lighting,skin,bindings,stations,count,sync)
  const bounds=lighting.bounds
  pose.update=scale=>{
    box.makeEmpty()
    for(let i=0;i<ids.length;i++){
      p.fromArray(coords,ids[i]).toArray(out,4*i)
      box.expandByPoint(p)
    }
    if(state.rings)for(let i=0;i<triangles.length;i++){
      const r=triangles[i]
      p.fromArray(coords,r.j)
      e.fromArray(coords,r.k).sub(p);f.fromArray(coords,r.l).sub(p)
      n.crossVectors(e,f)
      if(n.lengthSq()<1e-24)n.set(0,0,1)
      else n.normalize()
      out[4*i+3]=clearance(state.rings,coords,r,p,e,f,n)
    }
    box.getBoundingSphere(bounds)
    lighting.reach=.001*longest*scale
    bounds.radius+=lighting.reach+.002*scale
    pose.uniforms.groomScale.value=scale
    pose.maxStep=longest*.001*scale/segments
    skin.needsUpdate=true
    pose.version++
  }
  return pose
}

export function bindPose(state,lighting,skin,bindings,stations,count,sync){
  const {mesh,dots}=state
  // Uniform objects must survive a trim. Three can reuse a program without
  // invoking onBeforeCompile again when a new geometry replaces the old one.
  const uniforms=lighting.poseUniforms??={
    groomSkin:{},groomBindings:{},groomPath:{},groomScale:{},groomStride:{},groomMark:{}
  }
  uniforms.groomSkin.value=skin
  uniforms.groomBindings.value=bindings
  uniforms.groomPath.value=stations
  uniforms.groomStride.value=state.segments+1
  uniforms.groomMark.value=state.layer==='fuzz'?.00036:.00085
  lighting.bounds=mesh.geometry.boundingSphere=new T.Sphere()
  if(dots){
    Object.assign(dots.material.uniforms,uniforms)
    dots.geometry.boundingSphere=lighting.bounds
  }
  const data=mesh.userData.faceFibers
  let cached=0
  const pose={uniforms,version:0,count,
    sync(){
      if(cached===pose.version||lighting.pose!==pose)return
      cached=pose.version
      sync(state)
    }
  }
  for(const key of ['points','widths']){
    const array=lighting[key]=data[key]
    Object.defineProperty(data,key,{get(){pose.sync();return array},enumerable:true,configurable:true})
  }
  mesh.geometry.addEventListener('dispose',()=>{
    skin.dispose();bindings.dispose();stations.dispose()
    uniforms.groomSkin.value=uniforms.groomBindings.value=uniforms.groomPath.value=null
    lighting.pose=lighting.bounds=undefined
  })
  return pose
}
