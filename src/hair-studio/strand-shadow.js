import {materialVariants} from '../studio/material-variants.js'
import * as T from 'three'
import {N,stride} from './curves.js'
import {densityGrid} from './locks/optics.js'

// Sample in guide order. A clump with twice as many followers should cast
// twice the optical depth even if the source file shuffles its strand IDs.
function representatives(ids,guides){
  const starts=new Uint32Array(guides+1)
  for(const id of ids)starts[id+1]++
  for(let i=1;i<=guides;i++)starts[i]+=starts[i-1]
  const sorted=new Uint32Array(ids.length)
  for(let i=0;i<ids.length;i++)sorted[starts[ids[i]]++]=i
  const n=Math.min(ids.length,768)
  return Uint32Array.from({length:n},(_,i)=>sorted[Math.floor((i+.5)*ids.length/n)])
}

// Clip frames can contain only neutral corrections, despite allocating a
// texture. Ignore alpha, padding, and unreferenced slots in compact clips.
function hasContacts(count,bytes,slots){
  if(!bytes)return false
  for(let i=0;i<count;i++){
    const slot=slots?slots[i]-1:i
    if(slot<0)continue
    const k=4*slot
    if(bytes[k]!==128||bytes[k+1]!==128||bytes[k+2]!==128)return true
  }
  return false
}

// Rebuild only on a new simulation or clip sample. Reuse the volume between
// samples, including all temporal AA passes. Rest always uses the full fit.
function movingGrid(view){
  const {out,ids,times}=view.fibers
  const chosen=representatives(ids,view.motion.image.height)
  const points=new Float32Array(chosen.length*stride)
  const weight=128*ids.length/chosen.length
  const u=view.mesh.material.uniforms
  const {width,height,depth,data:rest}=u.extinction.value.image
  const size=[width,height,depth],data=new Float32Array(width*height*depth)
  const target={size,data,cell:1/u.gridScale.value,origin:u.gridOrigin.value.toArray()}
  const bytes=new Uint8Array(data.length)
  const texture=new T.Data3DTexture(bytes,...size)
  texture.format=T.RedFormat
  texture.magFilter=T.LinearFilter
  texture.minFilter=T.LinearMipmapLinearFilter
  texture.generateMipmaps=true
  const grid=new T.Vector4()
  function update(delta,offsets,slots){
    let travel=0
    for(let i=0;i<chosen.length;i++){
      const id=chosen[i],guide=ids[id]*N
      for(let j=0;j<N;j++){
        const knot=id*N+j,t=times?times[knot]:j,k=Math.floor(t)
        const a=(guide+k)*4,b=knot*3,c=i*stride+j*3
        const corr=offsets?(slots?slots[knot]-1:knot):-1
        for(let d=0;d<3;d++){
          const move=delta[a+d]
          const blend=k===t?move:move+(delta[a+d+4]-move)*(t-k)
          const push=corr<0?0:.001*(offsets[4*corr+d]-128)
          points[c+d]=out[b+d]+blend+push
          if(travel<.009)travel=Math.max(travel,Math.abs(blend+push))
        }
      }
    }
    const {ox,oy,oz,scale}=densityGrid(points,target)
    grid.set(ox,oy,oz,scale)
    for(let i=0;i<data.length;i++){
      const value=weight*data[i]+.5
      bytes[i]=value>=255?255:value
    }
    // Over the first two cells of travel, mix the exact fitted field into
    // the same lattice. Never feed the blended result into the next sample.
    if(travel<.009){
      const t=Math.max(0,(travel-.002)/.007),mix=t*t*(3-2*t)
      for(let i=0;i<bytes.length;i++)bytes[i]=rest[4*i]+mix*(bytes[i]-rest[4*i])+.5
    }
    texture.needsUpdate=true
  }
  return {texture,grid,update}
}

// The fitted density volume is measured in optical depth per cell. Integrate
// in the vertex stage so a close portrait and a wide shot cost the same. Use
// the actual view-space light directions, including comparison and orbit views.
const visibility=`
varying vec3 vStrandLight;
#ifdef STUDIO_PREVIEW
  varying vec2 vStrandRim;
#endif
`
const vertex=visibility+`
uniform highp sampler3D strandDensity;
uniform mat4 viewToStrand;
uniform vec4 strandGrid;
#if NUM_DIR_LIGHTS > 0
  struct DirectionalLight { vec3 direction; vec3 color; };
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
float strandMass(vec3 q){
  return 2.*textureLod(strandDensity,q,0.).r;
}
// Broad light sees a larger patch of hair at each step. One fine sample
// per vertex can otherwise turn small gaps between locks into dark steps.
float strandCone(vec3 q,float width){
  if(width<=1.)return strandMass(q);
  // The empty border of the fine grid gets mixed with hair in coarser
  // levels. Fade at the bounds so clamped texels cannot cast outside it.
  vec3 margin=(.5-abs(q-.5))*vec3(textureSize(strandDensity,0));
  float edge=clamp(2.*min(margin.x,min(margin.y,margin.z))/width,0.,1.);
  float mass=2.*textureLod(strandDensity,q,log2(width)).r;
  // Averaging density before extinction over-darkens partially open cones.
  return mass*edge/(1.+.22*(width-1.));
}
#ifdef STUDIO_PREVIEW
// The two rim lamps can light a temple or ear head-on after a rig rotation.
// Use the same optical scale as sky light. Retain a little scattered light.
float strandLamp(vec3 q,vec3 n,vec3 stepUV,float stepSize,vec3 direction,float access,float spread){
  vec3 l=normalize(mat3(viewToStrand)*direction);
  // Back-facing skin can still transmit diffuse light through thin tissue.
  float facing=dot(n,l);
  if(facing<=-.10)return access;
  vec3 d=l*stepUV;
  float tau=1.36*strandMass(q+.9*d)+2.05*strandCone(q+2.8*d,2.8*spread)
           +3.12*strandCone(q+5.5*d,5.5*spread)+3.92*strandCone(q+9.3*d,9.3*spread);
  float beam=(.10+.90*exp(-2.9*stepSize*tau))*(.8+.2*access);
  return mix(access,beam,smoothstep(-.10,0.,facing));
}
float strandSide(vec3 q,vec3 d,float stepSize,float spread){
  float tau=3.*strandMass(q+1.65*d)+4.3*strandCone(q+4.9*d,4.9*spread);
  return exp(-2.9*stepSize*tau);
}
#else
float strandBeam(vec3 q,vec3 d,float stepSize){
  float tau=1.08*strandMass(q+.94*d)+1.73*strandMass(q+2.34*d)
           +2.20*strandMass(q+4.36*d)+2.52*strandMass(q+6.94*d)
           +2.10*strandMass(q+10.03*d)+1.45*strandMass(q+13.63*d);
  return exp(-1.48*stepSize*tau);
}
#endif
vec3 strandVisibility(vec3 p,vec3 normal){
  #ifdef STUDIO_PREVIEW
    vStrandRim=vec2(1.);
  #endif
  vec3 cell=1./vec3(textureSize(strandDensity,0));
  vec3 q=(((viewToStrand*vec4(p,1.)).xyz-strandGrid.xyz)*strandGrid.w+.5)*cell;
  // All four faces of each slice and both ends have a zero border.
  if(any(greaterThan(abs(q-.5),.5+14.*cell)))return vec3(1.);
  float stepSize=min(1.,.0062*strandGrid.w);
  vec3 stepUV=stepSize*cell;
  vec3 n=normalize(mat3(viewToStrand)*normal+vec3(1.e-7));
  vec3 d=n*stepUV,sky=normalize(n+vec3(.05,.82,0.))*stepUV;
  q+=.20*d;
  float spread=0.;
  #ifdef STUDIO_PREVIEW
    // Below the jaw, normals turn across the hanging hair. Widen only
    // downward-facing receivers in the groom frame, independent of orbit.
    spread=.7*stepSize*smoothstep(.08,.60,-n.y);
  #endif
  float ambient=1.46*strandMass(q+.8*d)+2.4*strandCone(q+2.55*d,2.55*spread)
              +2.75*strandCone(q+5.3*d,5.3*spread)+1.7*strandCone(q+3.5*sky,3.5*spread);
  vec2 direct=vec2(1.);
  #ifdef STUDIO_PREVIEW
    // Average visibility through the opening and toward its two sides.
    // Use a head-space frame so orbiting the camera cannot steer these rays.
    vec3 side=vec3(-n.z,0.,n.x);
    side*=inversesqrt(max(dot(side,side),.00001));
    float left=strandSide(q,normalize(n-side)*stepUV,stepSize,spread);
    float right=strandSide(q,normalize(n+side)*stepUV,stepSize,spread);
    float access=.10+.90*(.50*exp(-2.9*stepSize*ambient)+.25*(left+right));
    #if NUM_DIR_LIGHTS > 0
      direct.x=strandLamp(q,n,stepUV,stepSize,directionalLights[0].direction,access,0.);
    #endif
    #if NUM_DIR_LIGHTS > 1
      direct.y=strandLamp(q,n,stepUV,stepSize,directionalLights[1].direction,access,0.);
    #endif
    #if NUM_DIR_LIGHTS > 2
      vStrandRim.x=strandLamp(q,n,stepUV,stepSize,directionalLights[2].direction,access,spread);
    #endif
    #if NUM_DIR_LIGHTS > 3
      vStrandRim.y=strandLamp(q,n,stepUV,stepSize,directionalLights[3].direction,access,spread);
    #endif
    return vec3(direct,access);
  #else
    float access=.4+.60*exp(-2.9*stepSize*ambient);
    #if NUM_DIR_LIGHTS > 0
      vec3 key=normalize(mat3(viewToStrand)*directionalLights[0].direction);
      direct.x=.13+.87*strandBeam(q,key*stepUV,stepSize);
    #endif
    #if NUM_DIR_LIGHTS > 1
      vec3 fill=normalize(mat3(viewToStrand)*directionalLights[1].direction);
      direct.y=.24+.76*strandBeam(q,fill*stepUV,stepSize);
    #endif
    return vec3(direct*mix(vec2(1.),vec2(access),vec2(.22,.38)),access);
  #endif
}
`

// The studio's first two directional lights are the key and fill. Leave the
// skin and cloth BRDFs intact. Soft contact also limits broad rim and sky light.
const directional='getDirectionalLightInfo( directionalLight, directLight );'
const lights=T.ShaderChunk.lights_fragment_begin.replace(directional,`${directional}
  #if UNROLLED_LOOP_INDEX == 0
    directLight.color*=vStrandLight.x;
  #elif UNROLLED_LOOP_INDEX == 1
    directLight.color*=vStrandLight.y;
  #elif UNROLLED_LOOP_INDEX == 2 && defined(STUDIO_PREVIEW)
    directLight.color*=vStrandRim.x;
  #elif UNROLLED_LOOP_INDEX == 3 && defined(STUDIO_PREVIEW)
    directLight.color*=vStrandRim.y;
  #else
    directLight.color*=vStrandLight.z;
  #endif
`)

function shadowShader(shader,uniforms,inactive){
  if(inactive==='strand-shadow-layers')shader.fragmentShader=shader.fragmentShader.replace('uniform float customBlend;','const float customBlend=0.;')
  if(inactive==='strand-shadow-makeup')shader.fragmentShader=shader.fragmentShader.replace('uniform bool makeupOn;','const bool makeupOn=false;')
  Object.assign(shader.uniforms,uniforms)
  shader.vertexShader=vertex+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
    vStrandLight=strandVisibility(mvPosition.xyz,transformedNormal);`)
  shader.fragmentShader=visibility+shader.fragmentShader
    .replace('#include <lights_fragment_begin>',lights)
    .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
      reflectedLight.indirectDiffuse*=vStrandLight.z;
      reflectedLight.indirectSpecular*=vStrandLight.z;`)
}

// Use private draw materials for this figure. The originals can be shared by
// a second figure, an export, or a different preview without retaining a
// sampler, program change, or reference to a groom that has been released.
export function createStrandShadows(group,studio,surface){
  const uniforms={
    viewToStrand:{value:new T.Matrix4()},
    strandGrid:{value:new T.Vector4()},
    strandDensity:{value:null}
  }
  const variants=materialVariants((shader,key)=>shadowShader(shader,uniforms,key))
  let moving,lastFit,lastVersion,lastOffsets,offsetVersion,lastSlots,textureLimit,separateSamplerBudget,lastCapabilities
  function density(view){
    const {mesh,motion}=view,u=mesh.material.uniforms
    const mode=u.offsetMode.value
    const offsets=mode===1||mode===2?u.offsets.value:null
    const slots=mode===2?u.slotMap.value:null
    if(lastFit===u.extinction.value&&motion.version===lastVersion&&offsets===lastOffsets&&
       offsets?.version===offsetVersion&&slots===lastSlots)return
    if(lastFit!==u.extinction.value){
      moving?.texture.dispose()
      moving=null
    }
    lastFit=u.extinction.value;lastVersion=motion.version
    lastOffsets=offsets;offsetVersion=offsets?.version;lastSlots=slots
    const delta=motion.image.data
    if(delta.some(v=>Math.abs(v)>.002)||hasContacts(view.fibers.ids.length*N,offsets?.image.data,slots?.image.data)){
      moving??=movingGrid(view)
      moving.update(delta,offsets?.image.data,slots?.image.data)
      uniforms.strandDensity.value=moving.texture
      uniforms.strandGrid.value.copy(moving.grid)
    }else{
      uniforms.strandDensity.value=u.extinction.value
      uniforms.strandGrid.value.set(...u.gridOrigin.value,u.gridScale.value)
    }
  }
  function receiver(source){
    // Studio skin uses 15 texture units. A jewelry mask can take the last
    // one. Compile out a disabled feature or preserve a fully occupied skin.
    let inactive=''
    if(textureLimit<=16&&!separateSamplerBudget&&source.defines?.JEWELRY_SLOTS){
      if(source!==surface?.material)return null
      if(!surface.uniforms.customBlend.value)inactive='-layers'
      else if(!surface.uniforms.makeupOn.value)inactive='-makeup'
      else return null
    }
    return 'strand-shadow'+inactive
  }
  function bind(mesh){
    if(mesh.isMesh&&mesh.receiveShadow)variants.bind(mesh,receiver)
  }
  function dispose(){
    variants.dispose()
    uniforms.strandDensity.value=null
    moving?.texture.dispose()
    moving=lastFit=lastOffsets=lastSlots=null
  }
  function prepare(renderer,camera){
    variants.begin()
    const view=studio.view,mesh=view?.mesh
    if(!renderer.shadowMap.enabled||!mesh?.material.defines?.FINE_STRANDS||view.suspended||!group.visible||
       !mesh.material.visible||!camera.layers.test(mesh.layers))return dispose()
    for(let node=mesh;node!==group;node=node.parent)if(!node?.visible)return dispose()
    const u=mesh.material.uniforms
    if(!u.extinction.value)return dispose()
    textureLimit=renderer.capabilities.maxTextures
    // strandDensity is sampled only by the vertex shader. The clothing mask,
    // makeup and skin layers are fragment samplers; do not count a vertex
    // sampler against the fragment-only limit.
    // Three replaces capabilities when the WebGL context is restored.
    // Avoid a synchronous GPU query for every frame and temporal sample.
    if(lastCapabilities!==renderer.capabilities){
      lastCapabilities=renderer.capabilities
      const gl=textureLimit<=16&&lastCapabilities.maxVertexTextures>=16&&renderer.getContext?.()
      separateSamplerBudget=!!gl&&gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)>=32
    }
    uniforms.viewToStrand.value.copy(mesh.matrixWorld).invert().multiply(camera.matrixWorld)
    density(view)
    group.traverseVisible(bind)
    variants.sweep()
  }
  return {prepare,restore:variants.restore,dispose}
}
