import * as T from 'three'
import {fiberDepth,depthVS,depthFS,splitGLSL} from './fiber-depth.js'
import {castSampler} from './fiber-cast.js'
import {atlasSampler} from './fiber-atlas.js'
import {fiberPoseGLSL,poseRibbon} from './fiber-pose.js'
import {groomVisibility} from './fiber-visibility.js'
import {applyLashSlot} from '../studio/material-slots.js'

const clamp=x=>Math.max(0,Math.min(1,x))
const fraction=(look,key,fallback=0)=>clamp((look[key]??fallback)*.01)
const prefix=(look,layer)=>layer==='mustache'&&look.mustacheLinked!==false?'beard':layer
const dye=new T.Color()

// Linear absorption through a strand. Melanin adds optical depth to the
// chosen base. Warm pigment attenuates the short wavelengths preferentially.
// Gray replaces natural pigment before dyeing, with independent stable
// thresholds per strand. No view or lighting data goes into portable color.
export function fiberColor(look,layer,seed,t=0,target=new T.Color(),grayOffset=0){
  const k=prefix(look,layer)
  target.set(look[k+'Color']??(layer==='fuzz'?'#d7b79c':'#392322'))
  const gray=clamp(fraction(look,k+'Gray')+grayOffset)
  const noise=((seed*3917.43+.37)%1)-.5
  const mass=1+noise*fraction(look,layer+'Variation',25)*.72
  if(seed<gray||gray===1){
    // Keep the original silver at the midpoint. Darken to charcoal below
    // it and lift toward white above it, before applying any dye.
    const brightness=fraction(look,k+'GrayBrightness',50)
    const gain=brightness<.5 ? (.25+1.5*brightness)**2 : 1+.92*(brightness-.5)
    target.setRGB(.68,.67,.64).multiplyScalar((1-.36*Math.abs(noise))*gain)
  }else{
    const depth=-Math.log(1-.985*fraction(look,k+'Melanin'))
    const warm=fraction(look,k+'Redness')
    target.r*=Math.exp(-mass*(depth*(1-.48*warm)))
    target.g*=Math.exp(-mass*(1.22*depth+.61*warm))
    target.b*=Math.exp(-mass*(1.43*depth+1.25*warm))
  }
  const amount=fraction(look,k+'Dye')
  if(amount===1)target.set(look[k+'DyeColor']??'#743b25')
  else if(amount)target.lerp(dye.set(look[k+'DyeColor']??'#743b25'),amount)
  const scale=(1+.035*t)/mass
  return target.setRGB(clamp(target.r*scale),clamp(target.g*scale),clamp(target.b*scale))
}

// The generators already maintain the final centerlines for rigging and
// projection. A plain paired ribbon (e.g. an imported or test strip) can
// also obtain its centers and widths from the two outlines.
function centerline(mesh){
  const {position}=mesh.geometry.attributes
  const count=position.count/2
  const data=mesh.userData.faceFibers
  if(data?.widths?.length===count&&data.points?.length===count*3)return data
  const p=position.array,points=new Float32Array(count*3),widths=new Float32Array(count)
  for(let i=0;i<count;i++){
    const j=i*6
    points[3*i]=(p[j]+p[j+3])*.5
    points[3*i+1]=(p[j+1]+p[j+4])*.5
    points[3*i+2]=(p[j+2]+p[j+5])*.5
    widths[i]=Math.hypot(p[j]-p[j+3],p[j+1]-p[j+4],p[j+2]-p[j+5])
  }
  return {points,widths}
}

function frameField(geometry,name,count){
  let attr=geometry.attributes[name]
  if(attr?.count!==count||attr.itemSize!==4){
    attr=new T.BufferAttribute(new Float32Array(count*4),4).setUsage(T.DynamicDrawUsage)
    geometry.setAttribute(name,attr)
  }
  attr.needsUpdate=true
  return attr.array
}

// Posed tangents, clearance over the root plane, signed offsets and local
// arc length per unit of strand coordinate for endpoint filtering.
export function updateFiberFrame(mesh){
  const g=mesh.geometry,{position,uv,normal}=g.attributes
  const {points,widths}=centerline(mesh)
  const off=frameField(g,'fiberOffset',position.count),tan=frameField(g,'fiberTangent',position.count)
  const p=position.array,gap=normal?.array,tex=uv.array
  let root=0,reach2=0
  for(let station=0;station<widths.length;station++){
    const i=3*station,j=6*station,k=8*station
    const v=4*station+1,t=tex[v]
    if(!t)root=i
    const prev=t>0&&station>0,next=t<1&&station+1<widths.length
    const a=prev?i-3:i,b=next?i+3:i
    const x=points[b]-points[a],y=points[b+1]-points[a+1],z=points[b+2]-points[a+2]
    const len=Math.sqrt(x*x+y*y+z*z)
    const inv=len>1e-10?1/len:0
    const dx=points[i]-points[root],dy=points[i+1]-points[root+1],dz=points[i+2]-points[root+2]
    const lift=gap?Math.abs(dx*gap[2*root]+dy*gap[2*root+1]+dz*gap[2*root+2]):0
    const span2=dx*dx+dy*dy+dz*dz
    reach2=Math.max(reach2,span2)
    tan[k]=tan[k+4]=x*inv
    tan[k+1]=tan[k+5]=inv?y*inv:1
    tan[k+2]=tan[k+6]=z*inv
    tan[k+3]=tan[k+7]=Math.max(lift,.07*Math.sqrt(span2))
    const dt=tex[next?v+4:v]-tex[prev?v-4:v]
    off[k+3]=off[k+7]=dt>0?len/dt:0
    off[k]=.5*(p[j]-p[j+3])
    off[k+1]=.5*(p[j+1]-p[j+4])
    off[k+2]=.5*(p[j+2]-p[j+5])
    off[k+4]=-off[k]
    off[k+5]=-off[k+1]
    off[k+6]=-off[k+2]
  }
  const state=settings.get(mesh)
  if(state){
    if(!state.pose)state.reach=Math.sqrt(reach2)
    state.points=points
    state.widths=widths
  }
  return mesh
}

const varying=`
varying vec3 vFiberAxis;
varying vec4 vFiberContact; // lateral shift, penumbra, near attenuation, local visibility
uniform vec2 fiberFinish;
uniform bool fiberShadowOnly;
varying vec3 vFiberStrip;
varying vec2 vFiberEnds;
uniform float fiberFade,fiberRoot;
uniform int fiberDebug;
`

// Pixel footprint of a circular cross-section. Widen the geometry by a
// filter radius on each side. Interpolate the distance to the centerline
// in pixels, then integrate the actual fiber over that pixel in fragment.
// An end-on cut still has a visible disk even at zero projected length.
const project=`
  vFiberID=gl_VertexID/2+1;
  transformed-=fiberOffset.xyz;
  #include <project_vertex>
  vec3 axis=mat3(modelViewMatrix)*fiberTangent.xyz;
  vFiberAxis=axis*inversesqrt(max(1.e-12,dot(axis,axis)));
  vec4 slope=projectionMatrix*vec4(axis,0.);
  float iw=1./max(.00001,gl_Position.w);
  vec2 projected=(slope.xy-gl_Position.xy*(iw*slope.w))*fiberViewport.zw;
  vec2 along=dot(projected,projected)>1.e-10?normalize(projected):vec2(0.,1.);
  vec2 across=vec2(-along.y,along.x);
  float radius=length(mat3(modelViewMatrix)*fiberOffset.xyz);
  float pixels=.5*radius*abs(projectionMatrix[1][1])*fiberViewport.w*iw;
  float filterRadius=1.;
  // Trace the first fraction of a millimetre to a plane at the
  // follicle. Only the transverse part displaces the narrow shadow.
  // At grazing angles or beyond contact range the volume takes over.
  float height=fiberTangent.w*1000.;
  vec3 view=isOrthographic?vec3(0.,0.,1.):normalize(-mvPosition.xyz);
  float faceOn=smoothstep(.16,.67,dot(view,vNormal));
  float contact=fiberFinish.y*fiberRoot*faceOn*(1.-smoothstep(.01,.77,height));
  #ifdef FIBER_ATLAS
    if(fiberCastReady)contact*=1.-fiberCastMix;
  #endif
  float pxPerMm=.0005*abs(projectionMatrix[1][1])*fiberViewport.w*iw;
  float cosine=dot(vNormal,fiberKeyVS);
  float shift=clamp(-dot(across,fiberKeyVS.xy)*height/max(.45,cosine),-.19,.19)
    *smoothstep(-.12,.45,cosine)*pxPerMm;
  float spread=pxPerMm*(.05+.19*min(.55,height));
  float skirt=smoothstep(0.,.025,contact)*(abs(shift)+spread);
  float side=(2.*uv.x-1.)*(pixels+filterRadius+skirt);
  float visibility=1.;
  #ifndef FIBER_DEPTH
  if(fiberCellSize.x>0.){
    vec3 cell=((viewToFiber*mvPosition).xyz-fiberGrid.xyz)*fiberGrid.w+.5;
    vec3 coord=cell/fiberCellSize;
    #ifdef FIBER_ATLAS
    float depth=fiberAtlas(coord,1.).r;
    #else
    if(textureSize(fiberField,0).z>int(fiberCellSize.z))coord.z=.5+.5*clamp(coord.z,.0,1.);
    float depth=textureLod(fiberField,coord,0.).r;
    #endif
    visibility=.4+.6*exp(-2.9*depth);
  }
  #endif
  vFiberContact=vec4(shift,spread,contact,visibility);
  float cap=uv.y==1.?pixels+filterRadius:0.;
  // Signed distances to the two ends of the physical shaft, as distinct
  // from its expanded raster bounds. Retain a round disk when end-on.
  float endOn=smoothstep(.84,.998,abs(dot(view,vFiberAxis)));
  if(uv.y==0.)cap=-filterRadius-pixels*endOn;
  float span=.5*length(projected)*iw*fiberOffset.w;
  vFiberEnds=vec2(span*uv.y+cap,span*(1.-uv.y)-cap)+pixels*vec2(endOn,1.);
  gl_Position.xy+=2.*gl_Position.w*(side*across+cap*along)/max(vec2(1.),fiberViewport.zw);
  vFiberStrip=vec3(side,pixels,uv.y);
`

const integral=`
  // Integral of a unit tent filter. Adjacent pixel weights sum to one
  // even for narrow strands translating through fractional pixel phases.
  float fiberCDF(float distancePx){
    float q=max(0.,1.-abs(distancePx));
    return distancePx<0.?.5*q*q:1.-.5*q*q;
  }
`
const physical=`
  #include <lights_physical_pars_fragment>
  ${integral}
  ${castSampler}
  uniform vec3 fiberKeyVS;
  float fiberBeam=1.;
  vec3 strandAxis(){
    return vFiberAxis*inversesqrt(max(1.e-10,dot(vFiberAxis,vFiberAxis)));
  }
  // Three calls this with the scene's actual irradiance, including
  // spot attenuation, directional shadows, local lamps and light color.
  void fiberLight(const in IncidentLight lamp,const in vec3 p,const in vec3 n,
                  const in vec3 eye,const in vec3 coat,const in PhysicalMaterial finish,
                  inout ReflectedLight result){
    vec3 axis=strandAxis();
    float v=clamp(dot(axis,eye),-1.,1.);
    float l=clamp(dot(axis,lamp.direction),-1.,1.);
    float cosL=sqrt(max(0.,1.-l*l));
    float cosV=sqrt(max(0.,1.-v*v));
    float azimuth=(dot(eye,lamp.direction)-v*l)/max(.08,cosL*cosV);
    float front=saturate(.5+.5*azimuth);
    float forward=(1.-front)*(1.-front);
    float reach=smoothstep(-.62,.64,dot(n,lamp.direction));
    float depth=(1.-smoothstep(.03,.77,vFiberStrip.z))*fiberRoot;
    float access=(1.-depth*(.63-.34*reach))*vFiberContact.w;
    float key=smoothstep(.91,.996,dot(lamp.direction,fiberKeyVS));
    vec3 light=lamp.color*RECIPROCAL_PI*access*mix(1.,fiberBeam,key);
    vec3 pigment=max(vec3(0.),finish.diffuseColor);
    float incident=(.17+.76*cosL)*(.1+.9*reach);
    vec3 bounce=pigment*sqrt(pigment)*(.065+.14*depth+.19*(1.-vFiberContact.w));
    result.directDiffuse+=light*(pigment*incident*(1.-.32*forward)+bounce*cosL);
    // Longitudinal lobes on opposite sides of the tangent half-angle.
    // Increasing roughness redistributes the peak over a wider band.
    float h=.5*(v+l);
    float w=.084+.248*roughness;
    float r=(h-.053)/w;
    float trt=(h+.114)/(w+.088);
    float tt=h/(w+.12);
    vec3 glint=vec3(.009/w)*exp2(-r*r);
    vec3 internal=sqrt(pigment)*(.059/(w+.17))*exp2(-trt*trt);
    // The path through an obliquely lit shaft is longer. Apply the dye
    // to transmitted flux before redirecting its share toward the rim.
    vec3 filtered=pow(max(pigment,vec3(.0001)),vec3(.45+.39*(1.-cosL)));
    vec3 transmission=filtered*(.083+.42*exp2(-tt*tt))*forward;
    float rim=.18+.82*(1.-abs(dot(n,eye)));
    result.directSpecular+=light*cosL*fiberFinish.x*((glint+internal)*(.21+.79*front)*(.19+.81*reach)+transmission*rim);
  }
  #undef RE_Direct
  #define RE_Direct fiberLight
`

const coverage=`
  #include <color_fragment>
  float radius=vFiberStrip.y;
  float t=vFiberStrip.z;
  float endDist=vFiberEnds.y;
  float startDist=vFiberEnds.x;
  float radial=length(vec2(vFiberStrip.x,max(0.,radius-endDist)));
  float weight=saturate(fiberCDF(radius-radial)+fiberCDF(radius+radial)-1.);
  weight*=saturate(fiberCDF(startDist)+fiberCDF(endDist)-1.);
  // Blend projected occlusion only through uncovered pixels. Its
  // footprint broadens as the fiber lifts, conserving optical mass.
  float width=radius+.5+vFiberContact.y;
  float lateral=(vFiberStrip.x-vFiberContact.x)/width;
  float shade=exp(-3.*lateral*lateral)*vFiberContact.z*(1.-fiberFade);
  shade*=saturate(3.*radius/width)*saturate(min(startDist,endDist)/width);
  if(fiberDebug!=0)shade=0.;
  diffuseColor.a*=weight*(1.-fiberFade);
  if(fiberDebug==1){
    diffuseColor.a=1.-smoothstep(.3,1.1,length(vec2(vFiberStrip.x,startDist)));
  }
  if(fiberShadowOnly)diffuseColor.a=0.;
  if(diffuseColor.a+shade<.0001)discard;
`

function compileVertex(shader,uniforms,pose){
  if(pose){
    Object.assign(shader.uniforms,pose.uniforms)
    shader.vertexShader=(pose.glsl??fiberPoseGLSL)+shader.vertexShader
      .replace('#include <beginnormal_vertex>',pose.ribbon??poseRibbon)
      .replace('#include <begin_vertex>','vec3 transformed=center.xyz+fiberOffset.xyz;')
  }
  Object.assign(shader.uniforms,uniforms)
  shader.vertexShader=depthVS+varying+`
    #ifndef FIBER_POSE
      attribute vec4 fiberOffset;
      attribute vec4 fiberTangent;
    #endif
    uniform bool fiberCastReady;
    uniform float fiberCastMix;
    uniform vec3 fiberKeyVS, fiberCellSize;
    uniform vec4 fiberGrid;
    ${atlasSampler}
    uniform mat4 viewToFiber;
    uniform vec4 fiberViewport;
  `+shader.vertexShader.replace('#include <project_vertex>',project)
}
function compile(shader,uniforms,pose){
  compileVertex(shader,uniforms,pose)
  shader.fragmentShader=depthFS+splitGLSL+varying+shader.fragmentShader
    .replace('#include <color_fragment>',`${coverage}
      if(fiberPass!=0&&fiberIsFront()!=(fiberPass==2))discard;
      if(fiberResolve>0.)diffuseColor.a=fiberResolvedOpacity(diffuseColor.a);
      if(fiberCastMix>0.)fiberBeam=mix(1.,fiberCastVisibility(-vViewPosition,.25),fiberCastMix);`)
    .replace('#include <normal_fragment_begin>',`
      vec3 normal=vNormal*inversesqrt(max(dot(vNormal,vNormal),1.e-10));
      vec3 nonPerturbedNormal=normal;`)
    .replace('#include <lights_physical_pars_fragment>',physical)
    .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
      float cavity=(1.-.47*fiberRoot*(1.-smoothstep(.02,.58,t)))*vFiberContact.w;
      reflectedLight.indirectDiffuse*=cavity;
      reflectedLight.indirectSpecular*=.25*cavity;`)
    .replace('#include <colorspace_fragment>',`#include <colorspace_fragment>
      float combined=gl_FragColor.a+shade*(1.-gl_FragColor.a);
      gl_FragColor.rgb*=gl_FragColor.a/max(.00001,combined);
      gl_FragColor.a=combined;`)
    .replace('#include <opaque_fragment>',`
      if(fiberDebug==1)outgoingLight=vec3(1.,.17,.01);
      if(fiberDebug==2)outgoingLight=.5+.5*strandAxis();
      if(fiberDebug==3)outgoingLight=vec3(.02,.22,.92);
      if(fiberDebug==4){
        outgoingLight=fiberPass==1?vec3(1.,.24,.025):vec3(.008,.84,.94);
        if(fiberPass==2)diffuseColor.a*=.55;
      }
      #include <opaque_fragment>`)
}

const settings=new WeakMap()
export const fiberState=mesh=>settings.get(mesh)
export const fiberLOD=mesh=>settings.get(mesh)?.fiberFade.value??0

export function lightFibers(mesh,look,layer){
  let u=settings.get(mesh)
  if(!u){
    u={
      fiberOrigin:{value:new T.Vector2()},fiberThrough:{value:null},fiberResolve:{value:0},
      fiberFront:{value:null},fiberPass:{value:0},
      fiberCastReady:{value:false},fiberCastMap:{value:null},viewToCast:{value:new T.Matrix4()},fiberCastMix:{value:0},
      fiberViewport:{value:new T.Vector4()},fiberFade:{value:0},fiberRoot:{value:0},fiberDebug:{value:0},
      fiberShadowOnly:{value:false},fiberFinish:{value:new T.Vector2()},fiberKeyVS:{value:new T.Vector3()},fiberCellSize:{value:new T.Vector3()},
      fiberGrid:{value:new T.Vector4()},fiberField:{value:null},viewToFiber:{value:new T.Matrix4()}
    }
    const uniforms={...u}
    settings.set(mesh,u)
    const mat=new T.MeshStandardMaterial({vertexColors:true,side:T.DoubleSide,transparent:true,depthWrite:false})
    mat.name='Facial fibers · '+layer
    mat.forceSinglePass=true
    mat.onBeforeCompile=shader=>compile(shader,uniforms,u.pose)
    mat.customProgramCacheKey=()=>'facial-fibers'
    mesh.material=mat
    const depth=fiberDepth(mesh,u,shader=>compileVertex(shader,uniforms,u.pose),coverage,varying+integral)
    const after=mesh.onAfterRender
    let fullCount
    mat.onBeforeRender=function(renderer,scene,camera,geometry,object,group){
      renderer.getCurrentViewport(u.fiberViewport.value)
      if(u.renderer!==renderer||u.camera!==camera||u.frame!==renderer.info.render.frame){
        u.fiberFade.value=0
        u.fiberKeyVS.value.set(0,0,0)
        u.fiberCellSize.value.set(0,0,0)
        u.fiberCastReady.value=false
        u.fiberCastMix.value=0
      }
      // Omit the draw only if this camera already received the skin film.
      // Keep the true curves available to picking, export and other views.
      if(u.fiberFade.value===1){
        fullCount=geometry.drawRange.count
        geometry.drawRange.count=0
      }
      depth(renderer,scene,camera,geometry,this,group)
    }
    mesh.onAfterRender=function(renderer,scene,camera,geometry,material,group){
      if(fullCount!==undefined){
        geometry.drawRange.count=fullCount
        fullCount=undefined
      }
      after.call(this,renderer,scene,camera,geometry,material,group)
    }
    mesh.userData.fiberLayer=layer
    // A binary ribbon in a full-body shadow map would darken the entire
    // light texel. The face receiver integrates optical depth instead.
    mesh.castShadow=false
    mesh.receiveShadow=true
  }
  const mat=mesh.material
  const visibility=look[groomVisibility]
  const shadowOnly=layer!=='lash'&&visibility?.shadowOnly===true
  mat.visible=shadowOnly||visibility?.[layer]!==false
  u.fiberShadowOnly.value=shadowOnly
  mat.opacity=layer==='fuzz'?.36:1
  u.fiberFinish.value.set(layer==='lash'?.48:layer==='fuzz'?.38:1,
    layer==='lash'||layer==='fuzz'?0:layer==='brow'?.29:.34)
  mat.roughness=fraction(look,prefix(look,layer)+'Roughness',48)
  if(layer==='lash'){
    mat.roughness=look.creatorLashes?.Roughness??.25
    applyLashSlot(mat,look)
    mat.color.set(0xffffff)
  }
  u.fiberRoot.value=visibility?.shadow===false?0:fraction(look,layer+'RootShadow',40)
  u.fiberDebug.value=shadowOnly?0:Math.max(0,['off','roots','direction','density','visibility'].indexOf(look.fiberDebug))
  u.fiberFade.value=0
  u.quality=look.fiberQuality??'auto'
  const length=layer==='mustache'&&(look.mustacheLengthMm??-1)<0?look.beardLengthMm:look[layer+'LengthMm']
  u.length=length??1
  return mesh
}
