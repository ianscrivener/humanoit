import {Color,Matrix3,Vector3,Vector4} from 'three'
import {accents,broadPatterns,finePatterns,porePatterns} from './identity.js'

// Skin is evaluated in neutral metres. The pore transform maps rest positions
// to the sample frame. Its transpose takes gradients back to the rest frame.
export function identityUniforms(){
  return {
    skinBroadField:{value:new Vector4()},skinFineField:{value:new Vector4()},
    skinPoreFrame:{value:new Matrix3()},skinPoreOffset:{value:new Vector4(0,0,0,0)},
    skinLocalAccent:{value:accents.map(()=>new Vector3())},
    skinSpeckCover:{value:new Vector4()},skinSpeckAbsorption:{value:new Color()}
  }
}
function field(out,pattern,strength){
  const {seed,spacing,pigment,flush}=pattern
  out.set(seed,1000/spacing,pigment*strength*.01,flush*strength*.01)
}
export function updateIdentity(u,s,active){
  // A zero depth switches off all additional sampling, including in bakes.
  if(!active){u.skinPoreOffset.value.w=0;return}
  field(u.skinBroadField.value,broadPatterns[s.skinBroadPattern],s.skinBroadStrength)
  field(u.skinFineField.value,finePatterns[s.skinFinePattern],s.skinFineStrength)
  const {offset,scale,depth}=porePatterns[s.skinPorePattern]
  const angle=s.skinPoreAngle*Math.PI/180,c=Math.cos(angle),t=Math.sin(angle)
  const stretch=Math.sqrt(1+s.skinPoreStretch*.015)
  u.skinPoreFrame.value.set(c/stretch,t/stretch,0,-t*stretch,c*stretch,0,0,0,1).multiplyScalar(1/scale)
  u.skinPoreOffset.value.set(...offset,depth*scale)
  accents.forEach(([key],i)=>{
    const id='skinLocal'+key
    u.skinLocalAccent.value[i].set(s[id+'Tone'],s[id+'Flush'],s[id+'Sheen']).multiplyScalar(.01)
  })
  u.skinSpeckCover.value.set(s.skinSpeckNose*.01,s.skinSpeckCheek*.01,s.skinSpeckOuter*.01,s.skinSpeckSeed)
  // Freckles absorb some light even at full saturation. The selected hue
  // transmits more of its own band. Neutral settings darken all bands equally.
  const tint=u.skinSpeckAbsorption.value.setHSL(s.skinSpeckHue/360,s.skinSpeckSaturation*.01,.5)
  tint.multiplyScalar(-1.32).addScalar(1.83)
}

export const identityGLSL=`
uniform vec4 skinBroadField,skinFineField,skinPoreOffset,skinSpeckCover;
uniform mat3 skinPoreFrame;
uniform vec3 skinSpeckAbsorption,skinLocalAccent[${accents.length}];

void directionalPores(vec3 p,float scale,float intensity,float blend,inout MicroSample relief,inout vec4 fine){
  vec3 uvw=skinPoreFrame*(p-vec3(0.,1.60,.09))+skinPoreOffset.xyz;
  MicroSample directional=skinNormals(uvw,scale,intensity);
  vec3 slope=transpose(skinPoreFrame)*directional.slope*skinPoreOffset.w;
  relief.slope=mix(relief.slope,slope,blend);
  relief.cavity=mix(relief.cavity,directional.cavity,blend);
  relief.variance=mix(relief.variance,directional.variance,blend);
  relief.fade=mix(relief.fade,directional.fade,blend);
  fine.r=mix(fine.r,complexionSample(uvw/scale).r,blend);
}

float accentMask(vec2 p,vec2 center,vec2 radius){
  vec2 d=(p-center)/radius;
  float a=max(0.,1.-dot(d,d));
  return a*a;
}
vec3 localAccents(vec2 p){
  vec3 values=vec3(0.);
  ${accents.map(([, ,x,y,w,h],i)=>`values+=skinLocalAccent[${i}]*accentMask(p,vec2(${x}.,${y}.),vec2(${w}.,${h}.));`).join('\n  ')}
  return values;
}

// The volume is trilinearly filtered. Sampling it on the anatomical axes
// reveals its square lattice across a flat forehead. Tilt each octave into
// a different plane and bend its coordinates with a coarser, smooth field.
vec3 pigmentField(vec3 p,vec4 config,float footprint){
  float pixel=footprint*config.y;
  if(pixel>=2.2||config.z+config.w<=0.)return vec3(0.);
  const mat3 turn=mat3(.36,.48,-.80,-.80,.60,0.,.48,.64,.60);
  vec3 q=turn*(p*config.y)+config.x*vec3(1.717,2.137,.419);
  vec3 flow=patchVolume(.61*q+13.);
  vec3 mid=patchVolume(turn*q+.31*flow.brg);
  vec3 v=.35*flow.gbr*(1.-smoothstep(.68,2.2,pixel))
        +.54*mid*(1.-smoothstep(.38,1.45,pixel));
  if(pixel<.66){
    vec3 grain=patchVolume(2.16*(turn*q.yzx)+.46*mid.gbr+7.);
    v+=.34*grain.brg*(1.-smoothstep(.17,.66,pixel));
  }
  float mel=v.r*(1.+.14*v.b)*config.z;
  // Reduced perfusion should read as pallor, not a green stain.
  float blood=v.g*config.w;
  return blood*vec3(.12,-.42,-.34)-mel*vec3(.86,1.,1.19);
}

vec3 speckHash(vec2 cell){
  vec3 v=fract(cell.xyx*vec3(.3117,.2731,.1393));
  v+=dot(v,v.yzx+17.21);
  return fract((v.xxy+v.yzz)*v.zyx);
}
// Each cell has one immutable spot and one independent rank. Density only
// reveals more ranks. Size, pigment strength and coverage never reseed them.
float speckLayer(vec2 uv,float density,float scale,float pixel){
  vec2 cell=floor(uv);
  vec3 a=speckHash(cell),b=speckHash(cell.yx+21.33);
  vec2 d=fract(uv)-.5;
  float r=(.066+.109*b.x)*scale;
  // The centre must fit the largest permitted radius at any size setting.
  d-=(a.xy-.5)*(.93-4.8*(.066+.109*b.x));
  d.x+=d.y*(b.y-.5)*.46;
  d.y*=1.+.5*b.y;
  float edge=max(.25*r,pixel*.57);
  float rank=clamp((density-a.z)*48.,0.,1.);
  float spot=1.-smoothstep(r-edge,r+edge,length(d));
  float mean=3.14159*r*r/(1.+.5*b.y);
  spot=mix(spot,mean,smoothstep(.13,.58,pixel));
  return rank*spot*(.3+.7*b.z);
}
float facialSpecks(vec3 p,float cheek,float nose,float density,float scale,float pixel){
  vec2 xy=p.xy+vec2(.12,-.18)*p.z;
  vec2 uv=mat2(.96,.28,-.28,.96)*xy*280.+skinSpeckCover.w*vec2(5.37,7.83);
  float large=speckLayer(uv,density,scale,pixel*280.);
  float small=speckLayer(mat2(1.31,-.96,.96,1.31)*uv+.713,density,scale,pixel*455.);
  float coverage=mix(mix(skinSpeckCover.z,skinSpeckCover.y,cheek),skinSpeckCover.x,nose);
  return (large+.71*small)*coverage;
}
`
