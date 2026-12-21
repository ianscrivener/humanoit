import {Box3} from 'three'
import {bindPose,poseTable,poseTablesGLSL} from './fiber-pose.js'

// A compact guide describes a curved shaft. Integrate its heading up to
// the requested station and retain both neighbours for the light tangent.
// Unlike the rendered path, the group membership never changes on a blink.
const lashGLSL=poseTablesGLSL+`
mat3 lashPath(int id,int station,out vec3 origin){
  vec4 start=groomRead(groomSkin,2*id);
  vec4 angle=groomRead(groomPath,id);
  float seg=float(groomStride-1);
  vec3 offset=vec3(0.),before=vec3(0.),after=vec3(0.);
  for(int k=1;k<groomStride&&k<=station+1;k++){
    float yaw=angle.x+angle.y*(float(k)/seg+.2);
    float pitch=clamp(angle.z+angle.w*((float(k)-.5)/seg-.5),-1.43,1.43);
    vec3 d=vec3(sin(yaw)*cos(pitch),sin(pitch),cos(yaw)*cos(pitch))*start.w;
    if(k<=station){offset+=d;before=d;}
    else after=d;
  }
  origin=start.xyz;
  return mat3(offset-before,offset,offset+after);
}
vec4 lashStation(int station,out vec3 n,out vec4 tangent,out float span){
  int id=station/groomStride,k=station%groomStride;
  float seg=float(groomStride-1);
  vec3 origin;
  mat3 curve=lashPath(id,k,origin);
  if(groomScale>0.){
    vec4 group=groomRead(groomBindings,id*2);
    vec3 base=vec3(0.),p;
    mat3 average=mat3(0.);
    for(int i=0;i<int(group.y);i++){
      int member=int(groomRead(groomBindings,2*(int(group.x)+i)+1).x);
      average+=lashPath(member,k,p);
      base+=p;
    }
    vec3 shift=base/group.y-origin;
    average*=group.z/group.y;
    float follow=groomRead(groomBindings,id*2+1).y*groomScale;
    for(int i=0;i<3;i++){
      float t=clamp(float(k+i-1)/seg,0.,1.);
      curve[i]=mix(curve[i],shift+average[i]+vec3(group.w*t,0.,0.),t*follow);
    }
  }
  vec4 surface=groomRead(groomSkin,2*id+1);
  n=surface.xyz;
  vec3 d=curve[2]-curve[0];
  float len=length(d);
  span=len*seg/(k==0||k==groomStride-1?1.:2.);
  tangent=vec4(len>1.e-10?d/len:vec3(0.,1.,0.),max(abs(dot(curve[1],n)),.07*length(curve[1])));
  float t=float(k)/seg;
  return vec4(origin+curve[1],2.*surface.w*(1.-.955*t*t));
}
vec4 fiberStation(int i){
  vec3 n;
  vec4 tangent;
  float span;
  return lashStation(i,n,tangent,span);
}
`
const lashRibbon=`
  vec3 objectNormal;
  vec4 fiberTangent;
  float lashSpan;
  vec4 center=lashStation(gl_VertexID/2,objectNormal,fiberTangent,lashSpan);
  vec4 fiberOffset=vec4(.5*center.w*fiberTangent.xyz,lashSpan);
`

export function gpuLashPose(mesh,lighting,active,segments,groups,sync){
  const n=active.length,stride=segments+1
  if(typeof WebGL2RenderingContext==='undefined'||!n||!groups||2*n>2048**2)return
  const skin=poseTable(2*n),bindings=poseTable(2*n),angles=poseTable(n)
  const b=bindings.image.data,a=angles.image.data,p=skin.image.data
  let index=0
  for(const {members,reach,sway} of groups){
    const start=index
    for(const {offset,follow} of members){
      const id=offset/(6*stride)
      b.set([start,members.length,reach,sway],8*id)
      b[8*id+5]=follow
      b[8*index+4]=id;index++
    }
  }
  const pose=bindPose({mesh,segments,layer:'lash'},lighting,skin,bindings,angles,n*stride,sync)
  pose.glsl=lashGLSL
  pose.ribbon=lashRibbon
  const bounds=new Box3()
  pose.update=clumping=>{
    let longest=0
    bounds.makeEmpty()
    for(let i=0;i<n;i++){
      const r=active[i],k=i*8,j=i*4
      bounds.expandByPoint(r.start)
      r.start.toArray(p,k)
      p[k+3]=r.step
      r.normal.toArray(p,k+4)
      p[k+7]=r.width
      a[j]=r.yaw;a[j+1]=r.drift;a[j+2]=r.lift;a[j+3]=r.arc
      longest=Math.max(longest,r.step*segments)
    }
    bounds.getBoundingSphere(lighting.bounds)
    lighting.reach=longest*(1+.18*clumping)
    lighting.bounds.radius+=lighting.reach+.002
    pose.maxStep=lighting.reach/segments
    pose.uniforms.groomScale.value=clumping
    skin.needsUpdate=angles.needsUpdate=true
    pose.version++
  }
  return pose
}
