import {MathUtils,Vector3,Vector4} from 'three'

// One close strip has parallax. Two curved plates facing the same direction
// need not share a catchlight when they are far apart. Project its tangent
// axes onto the reflected ray in units of the lamp distance. This keeps the
// same angular footprint calculation for the spot and the distant lights.
const closeStrip=9
const projectStrip=`
    if(i==${closeStrip}&&polishPlane.w>0.){
      vec3 point=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
      vec3 p=(point-polishPlane.xyz)*polishPlane.w;
      float front=1.-dot(source.xyz,p);
      if(front<=0.)continue;
      x.xyz=front*x.xyz+source.xyz*dot(p,x.xyz);
      y.xyz=front*y.xyz+source.xyz*dot(p,y.xyz);
      blur*=vec2(dot(x.xyz,x.xyz),dot(y.xyz,y.xyz));
    }
`

// A compact studio reflection for polished plates. Each source is an
// elliptical Gaussian in world directions. It affects the dielectric lobes
// only, so the diffuse bed still receives the shadow of the finger above it.
// No environment texture, camera coordinates or extra shadow samplers.
const functions=(count,fingers)=>`
${fingers?'uniform vec4 polishPlane;':''}
uniform vec4 polishCards[${count}];
vec3 polishRadiance(vec3 V,vec3 N,float roughness){
  vec3 R=inverseTransformDirection(reflect(-V,N),viewMatrix);
  vec3 dx=dFdx(R),dy=dFdy(R);
  float width=1.38*roughness*roughness;
  float energy=0.;
  for(int i=0;i<${count};i+=3){
    vec4 source=polishCards[i],x=polishCards[i+1],y=polishCards[i+2];
    float cosine=dot(R,source.xyz);
    if(cosine<=0.)continue;
    vec2 blur=vec2(width*width);${fingers?projectStrip:''}
    vec2 delta=vec2(dot(R,x.xyz),dot(R,y.xyz));
    vec2 u=vec2(dot(dx,x.xyz),dot(dx,y.xyz));
    vec2 v=vec2(dot(dy,x.xyz),dot(dy,y.xyz));
    vec2 radius=vec2(x.w,y.w);
    // Convolve the lobe and the pixel footprint with the source. Keep
    // integrated power stable when a reflection is smaller than a pixel.
    vec2 variance=radius*radius+blur+(u*u+v*v)/12.;
    float peak=radius.x*radius.y*inversesqrt(variance.x*variance.y);
    energy+=source.w*smoothstep(0.,.35,cosine)*peak*exp(-.5*dot(delta*delta,1./variance));
  }
  return vec3(.92,.96,1.)*energy;
}
`
// The card convolution for fingernails incorporates the actual pixel
// footprint. Avoid adding a second blur from Three's environment-map LOD.
const response=(base,coat,coverage='')=>`
reflectedLight.indirectSpecular+=${coverage}polishRadiance(geometryViewDir,geometryNormal,${base})
  *EnvironmentBRDF(geometryNormal,geometryViewDir,material.specularColor,material.specularF90,material.roughness);
#ifdef USE_CLEARCOAT
clearcoatSpecularIndirect+=polishRadiance(geometryViewDir,geometryClearcoatNormal,${coat})
  *EnvironmentBRDF(geometryClearcoatNormal,geometryViewDir,material.clearcoatF0,material.clearcoatF90,material.clearcoatRoughness);
#endif
`
const rad=MathUtils.degToRad
const valid=(x,min,max,def)=>Number.isFinite(x)?MathUtils.clamp(x,min,max):def

function placeStrip(plane,look,active){
  const p=look.keyTarget
  if(active&&look.keySpot===true&&Array.isArray(p)&&p.length===3&&
     Number.isFinite(p[0])&&Number.isFinite(p[1])&&Number.isFinite(p[2])){
    // Match the studio key's centimetres and distance limits.
    plane.set(p[0],p[1],p[2],100/valid(look.keyDistance,25,300,60))
  }else plane.set(0,0,0,0)
}

// The ten enamel materials of a pair share a uniform, including when the
// two sides have different pigments. A moving lamp never rebuilds a nail.
export function enamelLight({fingers=false}={}){
  const lighting=fingers
    ?'if(polishCards[0].w>0.){'+response('max(.0525,material.roughness-geometryRoughness)','max(.0525,material.clearcoatRoughness-geometryRoughness)','(1.-foldWeight)*')+'}'
    :'if(polishCards[0].w>0.){'+response('material.roughness','material.clearcoatRoughness')+'}'
  const cards={value:Array.from({length:fingers?18:12},()=>new Vector4())}
  const plane={value:new Vector4(0,0,0,0)}
  const basePrograms=new WeakMap()
  const axis=new Vector3(),right=new Vector3(),up=new Vector3(),pitch=new Vector3()
  let enabled=false,previous
  function compile(shader){
    shader.uniforms.polishCards=cards
    if(fingers)shader.uniforms.polishPlane=plane
    const end='#include <lights_fragment_end>'
    shader.fragmentShader=shader.fragmentShader
      .replace('void main() {',functions(cards.value.length,fingers)+'\nvoid main() {')
      .replace(end,end+'\n'+lighting)
  }
  return function update(look,plates){
    // A tall window catches the steeper forward-facing nails on a heel
    // lift. Share the existing reflection cards, with no extra samples.
    const portrait=look.realisticShading?.nailWindow??0
    const power=look.light==='none'?0:(valid(look.polishPower,0,200,0)+.4*portrait)*.01*2**valid(look.exposure,-8,8,0)
    // A finger already uses the film program. Keep its uniform set stable
    // at zero power, or a cached variant can restore a stale lamp array.
    const needed=fingers||power>0||look.light==='none'&&enabled
    if(enabled!==needed){
      enabled=needed
      for(const {enamel,film} of plates){
        if(film)enamel.onBeforeCompile=shader=>{film.compile(shader);compile(shader)}
        else if(enabled){
          // The toe plate already shades its own folds. Keep that contact
          // term while reflections are active and on return to zero.
          const base=Object.hasOwn(enamel,'onBeforeCompile')&&enamel.onBeforeCompile
          if(base)basePrograms.set(enamel,base)
          enamel.onBeforeCompile=base?shader=>{base(shader);compile(shader)}:compile
        }else if(basePrograms.has(enamel)){
          enamel.onBeforeCompile=basePrograms.get(enamel)
          basePrograms.delete(enamel)
        }else delete enamel.onBeforeCompile
        enamel.needsUpdate=true
      }
    }
    if(!enabled)return
    const angle=valid(look.polishAngle,-180,180,0)
    const elevation=valid(look.polishElevation,-80,80,28)
    const size=valid(look.polishSize,45,180,100)*.01
    const strip=fingers&&look.polishStrip===true
    // The key can move independently of the reflection controls.
    if(fingers)placeStrip(plane.value,look,strip&&power>0)
    if(previous&&previous[0]===power&&previous[1]===angle&&previous[2]===elevation&&
       previous[3]===size&&previous[4]===strip&&previous[5]===portrait)return
    previous=[power,angle,elevation,size,strip,portrait]
    if(strip)pitch.set(Math.cos(rad(angle)),0,-Math.sin(rad(angle)))
    function panel(i,az,el,w,h,radiance,roll=0){
      axis.setFromSphericalCoords(1,rad(90-el),rad(az+angle))
      right.set(0,1,0).cross(axis).normalize().applyAxisAngle(axis,rad(roll))
      if(strip){
        // Tilt the entire array about the key's horizontal axis so the
        // separation and roll of the strip stay fixed even over the poles.
        axis.applyAxisAngle(pitch,-rad(elevation))
        right.applyAxisAngle(pitch,-rad(elevation))
        w*=size;h*=size;radiance/=size*size
      }
      up.crossVectors(axis,right)
      cards.value[i].set(...axis,power*radiance)
      cards.value[i+1].set(...right,Math.sin(rad(w)))
      cards.value[i+2].set(...up,Math.sin(rad(h)))
    }
    if(strip){
      // Compact key, two narrow strips and wall, ceiling and floor returns.
      // All directions are local to the key, shared by both hands.
      panel(0,0,0,3.2,2.7,200,50)
      panel(3,57,22,6.4,1,30,-13)
      panel(6,-42.5,-20.75,35,9,1.4,-5)
      panel(closeStrip,-29.5,-9.5,6.2,1.6,24,-12)
      panel(12,-45.25,68,19,2.2,7.4,-11.5)
      panel(15,-85,-62.5,38,5.2,.9,75)
      return
    }
    if(fingers){
      // Two catchlights, a wide softbox and a dim lower reflection.
      panel(0,0,elevation,8*size,17.5*size,29/(size*size),20)
      panel(3,55,29,6.7*size,5*size,9/(size*size),-17)
      panel(6,-49,-17,24,8,2.2,10)
      panel(9,-97,-73,20,6.8,1.46,47)
      // Clear the unused directions when returning from the strip.
      for(let i=12;i<cards.value.length;i++)cards.value[i].set(0,0,0,0)
      return
    }
    // A rectangular catchlight and three broader, dimmer bounce cards.
    panel(0,0,elevation,7*size,11*size,26/(size*size),-30)
    panel(3,-60,9,16,14,1.2)
    panel(6,-107,-51,19,18,.63)
    if(portrait>0)panel(9,165,46,5,19,portrait*.15,11)
    else panel(9,5,-22,19,7.5,1.8,-14)
  }
}
