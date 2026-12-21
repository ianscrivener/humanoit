import * as T from 'three'
import {bindPose,poseTable,poseTablesGLSL} from './fiber-pose.js'

// Every station has its own welded triangle. The shadow pass needs only a
// single station; ribbons also evaluate the neighbours for their tangent.
const browGLSL=poseTablesGLSL+`
vec4 browStation(int i,out vec3 n){
  vec4 tri=groomRead(groomPath,3*i);
  vec4 uvFree=groomRead(groomPath,3*i+1);
  vec4 rest=groomRead(groomPath,3*i+2);
  ivec3 ids=ivec3(tri.xyz);
  vec3 a=groomRead(groomSkin,ids.x).xyz;
  vec3 e=groomRead(groomSkin,ids.y).xyz-a;
  vec3 f=groomRead(groomSkin,ids.z).xyz-a;
  vec3 p=a+e*uvFree.x+f*uvFree.y;
  n=groomRead(groomSkin,ids.x+1).xyz*(1.-uvFree.x-uvFree.y)
    +groomRead(groomSkin,ids.y+1).xyz*uvFree.x
    +groomRead(groomSkin,ids.z+1).xyz*uvFree.y;
  if(dot(n,n)<1.e-12)n=rest.xyz;
  n*=inversesqrt(max(1.e-30,dot(n,n)));
  vec3 offset=n*rest.w;
  if(any(notEqual(uvFree.zw,vec2(0.)))){
    vec3 edge=e-n*dot(e,n);
    edge*=inversesqrt(max(1.e-30,dot(edge,edge)));
    offset+=edge*uvFree.z+cross(n,edge)*uvFree.w;
  }
  return vec4(p+offset*groomScale,tri.w*groomScale);
}
vec4 fiberStation(int i){
  vec3 n;
  return browStation(i,n);
}
`

const browRibbon=`
  int station=gl_VertexID/2;
  int start=station-station%groomStride;
  int first=max(start,station-1),last=min(start+groomStride-1,station+1);
  vec3 objectNormal,rootNormal;
  vec4 center=browStation(station,objectNormal);
  vec3 left=first==station?center.xyz:fiberStation(first).xyz;
  vec3 right=last==station?center.xyz:fiberStation(last).xyz;
  vec3 offset=center.xyz-browStation(start,rootNormal).xyz;
  float browSpan=length(right-left);
  vec3 direction=browSpan>1.e-10?(right-left)/browSpan:vec3(0.,1.,0.);
  vec4 fiberTangent=vec4(direction,max(abs(dot(offset,rootNormal)),.07*length(offset)));
  vec4 fiberOffset=vec4(.5*center.w*direction,browSpan*float(groomStride-1)/float(last-first));
`

export function gpuBrowPose(state,lighting,sync){
  const {model,offsets,coords,moving,rest,segments,widthAt,interpolate}=state
  const {knots,contacts,hairs}=model
  if(typeof WebGL2RenderingContext==='undefined'||!contacts.length||
    Math.max(3*knots.length,3*contacts.length,2*offsets.length)>2048**2)return
  // Interleave positions and normals in the dynamic skin table. Both the
  // contact and curve tables address position texels directly.
  const index=new Int32Array(coords.length/3)
  offsets.forEach((j,i)=>{index[j/3]=2*i})
  const skin=poseTable(2*offsets.length),out=skin.image.data
  const bindings=poseTable(3*contacts.length),stations=poseTable(3*knots.length)
  const box=new T.Box3(),p=new T.Vector3()
  function bind(data,i,{j,k,l,u,v}){
    data[i]=index[j/3];data[i+1]=index[k/3];data[i+2]=index[l/3]
    data[i+4]=u;data[i+5]=v
  }
  // Use the existing follicle shader with the first triangle edge as
  // its forward direction, including roots without an exposed strand.
  for(let i=0;i<contacts.length;i++){
    bind(bindings.image.data,12*i,contacts[i])
    bindings.image.data[12*i+6]=1
  }
  let longest=0,extent=0
  for(const hair of hairs)longest=Math.max(longest,hair.length)
  // Each station stores triangle indices and width, barycentrics and
  // free-tip offset, then the fallback rest normal and signed lift.
  for(let i=0;i<knots.length;i++){
    const {binding,height,along=0,across=0}=knots[i],data=stations.image.data,k=i*12
    bind(data,k,binding)
    data[k+3]=widthAt(model,i)
    data[k+6]=along;data[k+7]=across
    interpolate(p,rest,binding).toArray(data,k+8)
    data[k+11]=height
    extent=Math.max(extent,height*height+along*along+across*across)
  }
  const pose=bindPose(state,lighting,skin,bindings,stations,knots.length,sync)
  lighting.browBox=new T.Box3()
  pose.glsl=browGLSL
  pose.ribbon=browRibbon
  pose.update=scale=>{
    box.makeEmpty()
    for(let i=0;i<offsets.length;i++){
      const j=offsets[i]
      p.fromArray(coords,j).toArray(out,8*i)
      box.expandByPoint(p)
      p.fromArray(moving,j).toArray(out,8*i+4)
    }
    lighting.browBox.copy(box).expandByScalar((Math.sqrt(extent)+.002)*scale)
    box.getBoundingSphere(lighting.bounds)
    lighting.bounds.radius+=(Math.sqrt(extent)+.002)*scale
    lighting.reach=longest*scale
    // Allow for foreshortened steps stretched by an expression. The
    // atlas shader rejects excess samples using the actual posed length.
    pose.maxStep=2*longest*scale/segments
    pose.uniforms.groomScale.value=scale
    skin.needsUpdate=true
    pose.version++
  }
  return pose
}
