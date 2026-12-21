// Shape, pigment, cosmetic coverage and specular response are deliberately
// independent. Rest-space distances travel with the skin through smiles.
import * as T from 'three'
import {lipMapHeight,lipMapWidth,unpackLipMap} from '../lips/map.js'
import {makeLipRelief,makeLipSurface} from './lip-relief.js'
import {lipBounds} from './pigment.js'
import {bell,smooth} from './surface.js'

export function lipField(body){
  const a=body.anchor,values=new Float32Array(a.length)
  for(let i=0;i<values.length;i+=3){
    values[i]=-24
    if(body.engine!=='epic'||i>=24049*3)continue
    const x=Math.abs(a[i]*1000),y=a[i+1]*1000-1600,z=a[i+2]*1000
    if(x>=36||y> -42||y< -88||z<88)continue
    const [top,bottom]=lipBounds(a,x)
    const seam=-63.55-.04*x-.52*smooth(14,25,x)+.24*bell((x-6)/4)
    const rise=y-seam
    const span=rise>0?top-seam:seam-bottom
    // Distance from the outer rim in millimetres, normalised vertical
    // position across each half, and accessibility of the exterior lip.
    values[i]=Math.min(top-y,y-bottom,25.5-x)
    values[i+1]=Math.max(-2,Math.min(2,rise/Math.max(1.3,span)))
    values[i+2]=smooth(113-.023*x*x,123-.023*x*x,z)
  }
  return new T.BufferAttribute(values,3)
}

function lipTexture(bytes,format,name){
  const tex=new T.DataTexture(bytes,lipMapWidth,lipMapHeight,format)
  tex.name=name
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.generateMipmaps=true
  tex.anisotropy=4
  tex.needsUpdate=true
  return tex
}

// A material owns its sampler, including in Compare. The personalized
// texture replaces the R8 relief on the same unit, keeping the WebGL budget.
let relief,procedural
export function lipTextures(){
  relief??=makeLipRelief()
  const base=lipTexture(relief,T.RedFormat,'Vermilion · Humanoit relief')
  const uniform={value:base}
  let stamp
  function update(value,fidelity=false){
    const surface=value??(fidelity?(procedural??=makeLipSurface(relief)):undefined)
    if(stamp===surface)return
    let next=base
    if(value!=null){
      const {bytes,source}=unpackLipMap(value)
      next=lipTexture(bytes,T.RGBAFormat,'Vermilion · '+source)
    }else if(fidelity)next=lipTexture(surface,T.RGBAFormat,'Vermilion · Humanoit surface')
    if(uniform.value!==base)uniform.value.dispose()
    uniform.value=next
    stamp=surface
  }
  return {uniform,update,dispose(){update(undefined);base.dispose()}}
}

export const lipGLSL=`
uniform vec4 lipFinish;
uniform vec2 lipFilm; // fidelity mode, moisture at the wet line
uniform vec2 lipResponse; // light spread near contact and fold definition
uniform vec3 lowerLipTint;
uniform vec3 lipControls; // lower blend, custom chart present, chart strength
uniform sampler2D lipSurface;
varying vec3 vLipBand;
float lipBorder(vec3 p){
  float x=abs(p.x)*1000.;
  float side=smoothstep(10.,25.,x);
  float lower=1.-smoothstep(-.4,.35,vLipBand.y);
  // Edge width is an art control, not an anatomical constant. The centre
  // of the bow can stay legible while the outer third dissolves into skin.
  float width=.94-.33*lipResponse.y+lipFinish.z*(6.15-2.55*lower+1.12*side);
  // At high softness let the bow diffuse further without washing out the lower rim.
  width+=smoothstep(.78,1.,lipFinish.z)*mix(1.55,-.32,lower)*(1.-.5*side);
  float limit=lipFinish.w*side*(1.24+1.45*lower);
  float d=vLipBand.x-limit+lipFinish.z*(.26+.87*lower)*(1.-side);
  if(lipFilm.x>.5&&lipControls.y<.5&&abs(d)<12.){
    // Preserve the peaks, leaving a soft edge near the commissures.
    float u=p.x*1000.;
    float ripple=.16*sin(1.7*u+2.4*lower)+.095*sin(4.2*u+.8*sin(u))+.05*sin(9.7*u);
    d+=ripple*(1.-.45*side);
    width*=.55+.22*side;
  }
  return smoothstep(-.82*width,1.16*width,d)*(1.-lipFinish.w*smoothstep(17.,26.,x)*.87);
}
// Filter in the neutral frame. An RGBA8 chart uses signed height, pigment
// and roughness centred on byte 128. Alpha is linear wetness, not coverage.
vec4 sampleLipChart(vec3 p){
  vec2 uv=vec2(.5+p.x/.0508,.5-.5*vLipBand.y);
  vec2 du=dFdx(uv),dv=dFdy(uv);
  if(vLipBand.x<0.||vLipBand.z<=0.)return vec4(0.);
  vec4 field=textureGrad(lipSurface,uv,du,dv)-vec4(vec3(128./255.),0.);
  float core=smoothstep(.025,.19,abs(vLipBand.y))*smoothstep(.0,2.7,vLipBand.x);
  if(lipControls.y<.5){
    if(lipFilm.x<.5)
      return vec4(field.r*core*vLipBand.z*lipFinish.y*(1.-smoothstep(.014,.025,abs(p.x))),0.,0.,0.);
    field*=vLipBand.z*(1.-smoothstep(.016,.025,abs(p.x)));
    float relief=lipFinish.y*(2.12-1.02*lipFinish.y);
    field.r*=core*relief;
    field.g*=smoothstep(0.,1.25,vLipBand.x)*(.88+.5*lipResponse.y);
    field.ba*=core*vec2(1.,lipFilm.y);
    return field;
  }
  // Only the height contribution follows the relief slider. No donor
  // sample is mixed in as the artist fades the captured surface.
  field*=lipControls.z*vLipBand.z*(1.-smoothstep(.020,.0254,abs(p.x)));
  field.r*=core*lipFinish.y;
  field.gba*=smoothstep(.0,1.5,vLipBand.x)*smoothstep(.015,.11,abs(vLipBand.y));
  return field;
}
// The screen direction perpendicular to the gradient of the lip band
// follows a row of grooves. Compare its 3D length on the template and
// on the deformed surface, independent of perspective and head rotation.
float lipSlopeGain(vec3 p,vec3 dx,vec3 dy){
  if(lipControls.y<.5 && lipFilm.x<.5)return 1.;
  vec2 along=vec2(dFdy(vLipBand.y),-dFdx(vLipBand.y));
  vec3 rest=dFdx(p)*along.x+dFdy(p)*along.y;
  vec3 posed=dx*along.x+dy*along.y;
  float stretch=sqrt((dot(posed,posed)+1.e-20)/(dot(rest,rest)+1.e-20));
  float strength=lipControls.y>.5?lipControls.z:1.;
  float weight=smoothstep(.0,2.7,vLipBand.x)*vLipBand.z*strength*lipFinish.y;
  return 1.+weight*clamp(1.35*(1.-stretch),-.56,.45);
}
float lipCoating(vec3 p){
  float rim=smoothstep(.09,1.15,abs(vLipBand.y));
  return lipBorder(p)*cosmetics.x*(1.-lipFinish.x*.85*rim);
}
vec3 colourLips(vec3 skin,vec3 p,vec4 detail,float separateAO,float pigment){
  float lip=lipBorder(p);
  float top=smoothstep(-.08,.2,vLipBand.y);
  float core=1.-smoothstep(.04,.84,abs(vLipBand.y));
  float tone=clamp(.61+.45*dot(skin,vec3(.59,.31,.1)),.48,1.1);
  // A thin, partially transmitting layer preserves the native colour
  // variation. Use a separate narrower region for the contact line.
  vec3 tissue=skin*mix(vec3(1.),mix(vec3(1.01,.52,.6),vec3(.94,.46,.54),top),lip);
  vec3 tint=mix(vermilionTint,lowerLipTint,(1.-top)*lipControls.x);
  vec3 dye=tint*tone*(1.+.22*(detail.g-.5)+.11*(detail.a-.5));
  dye*=mix(vec3(1.12,1.03,1.06),vec3(.91,.97,1.),top);
  // Finite-layer Kubelka–Munk composition. Artist RGB approximates
  // infinite-layer reflectance. Estimate channel optical depth from tint,
  // not a measured pigment concentration. At zero thickness R=0 and T=1.
  float coverage=lipCoating(p);
  vec3 Rinf=clamp(dye,.001,.985);
  vec3 attenuation=pow(vec3(1.-coverage),vec3(.48,.84,.71));
  vec3 denom=1.-Rinf*Rinf*attenuation*attenuation;
  vec3 reflectance=Rinf*(1.-attenuation*attenuation)/denom;
  vec3 transmittance=(1.-Rinf*Rinf)*attenuation/denom;
  vec3 result=reflectance+transmittance*transmittance*tissue/max(vec3(.001),1.-tissue*reflectance);
  result*=exp(-vec3(.38,1.18,.95)*lip*pigment);
  if(lipFilm.x>.5&&lipControls.y<.5&&lip>0.){
    float rim=4.*lip*(1.-lip)*vLipBand.z;
    float edge=(.23*(detail.g-.5)+.09*(detail.a-.5))*rim;
    result*=1.+edge+.083*rim*top;
    result*=mix(vec3(1.),vec3(.90,.86,.91),lip*top);
    result*=exp(-vec3(.74,.43,.37)*pigment*lip);
  }
  result*=1.+lip*vec3(.02,-.10,-.075)*core;
  // Tint the recessed, moist part of the fold. The actual opening and
  // its outline still come from the mesh, including for open-mouth poses.
  float recess=1.-smoothstep(.04,.38,abs(vLipBand.y));
  result*=1.-vec3(.48,.62,.57)*lip*recess*(1.-.29*vLipBand.z)*(1.-separateAO*vLipBand.z);
  return result;
}
`
