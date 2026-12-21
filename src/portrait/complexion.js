import {mapSize} from '../skin/face-map.js'
import {lidGLSL} from './periocular.js'
import {lipGLSL} from './vermilion.js'
import * as T from 'three'
import {smooth,bell,spot,random,sat} from './surface.js'
import {lipBounds} from './pigment.js'

const groups={
  Skin:[['skinTexture','Texture',65],['skinRoughness','Roughness',52],['skinFlush','Flush',32],['skinFreckles','Freckles',8]],
  Eyes:[['eyeColor','Iris color','#845229'],['eyeIris','Iris size',50],['eyePupil','Pupil size',40],
    ['eyeRing','Limbal ring',55],['eyeVeins','Veins',40],['eyeVesselReach','Vessel reach',65],['eyeIrisDepth','Iris depth',55],['eyeWetness','Wetness',62]],
  Brows:[['browColor','Brow color','#392322'],['browDensity','Density',68],['browLength','Brow length',0],['browSoftness','Brow softness',0]],
  Beard:[['beardColor','Beard color','#392322'],['beardDensity','Density',0],['beardLength','Stubble to short beard',0],
    ['beardCheeks','Cheek coverage',80],['beardChin','Chin coverage',100],
    ['beardSoulPatchDensity','Soul patch density (−1 links to chin)',-1],
    ['beardMustache','Linked mustache coverage',85],['beardMustacheDensity','Mustache density (−1 links to beard)',-1]],
  Lips:[['lipColor','Lip color','#af565f'],['lipLowerColor','Lower lip color','#af565f'],['lipLowerMix','Lower lip mix',0],
    ['lipTint','Tint',15],['lipGloss','Gloss',28],['lipWetness','Wet line',40],['lipGradient','Gradient tint',0],['lipFeather','Edge softness',60],
    ['lipScattering','Light at the seam',0],['lipDefinition','Fold definition',0],
    ['lipCorners','Corner fade',55],['lipFine','Lip relief',30],['lipMapStrength','Captured surface',100],['lipBounce','Lift baked lip shadows',0]],
  Nails:[['nailColor','Nail color','#edc5b7'],['nailTint','Polish',18]]
}
export const appearanceControls=Object.entries(groups).flatMap(([group,items])=>items.map(([id,label,value])=>({
  id,label,group,type:typeof value==='number'?'range':'color',min:value===-1?-1:0,max:100,step:1,default:value
})))
export const beardKeys=appearanceControls.filter(c=>c.group==='Beard').map(c=>c.id)
export const defaults=Object.fromEntries(appearanceControls.map(c=>[c.id,c.default]))
const value=(look,id)=>sat((Number.isFinite(look[id])?look[id]:defaults[id])*.01)

// The masks follow the welded LOD0 vertex IDs through poses and identity
// changes. Mouth self-occlusion is strongest at the contact line of the lips.
export function featureMasks(body){
  const a=body.anchor
  const features=new Float32Array(a.length/3*4)
  if(body.engine!=='epic')return features
  const nails=body.nailMask
  if(nails)for(let i=0;i<nails.length;i++)features[i*4+3]=nails[i]
  for(let i=0;i<Math.min(24049,a.length/3);i++){
    const x=Math.abs(a[3*i])*1000,y=a[3*i+1]*1000-1600,z=a[3*i+2]*1000
    if(y< -116||y>125)continue
    let lip=0,inner=0,vascular=0
    if(z>45){
      if(y< -45&&y> -84&&x<29&&z>90){
        const [top,bottom]=lipBounds(a,x)
        const edge=Math.min(top-y,y-bottom)
        const envelope=smooth(26.8,23.8,x)
        lip=smooth(-1.12,.78,edge)*envelope
        const line=-63.39-.037*x+.22*Math.sin(.26*x)
        const seal=bell((y-line)/1.65)
        const deep=smooth(124.1-.019*x*x,119-.021*x*x,z)
        inner=lip*Math.max(deep,seal)
      }
      // The lateral camera sees the inner septal wall through the rim.
      // Include it in cavity occlusion while preserving the exposed tip.
      const vestibule=spot(x,y,7.8,-34.2,6.2,3.65)*smooth(134,128,z)*smooth(1.9,4.1,x)
      const nostril=Math.max(vestibule,spot(x,y,10.48,-37.33,4.75,3.15)*smooth(123.4,120,z))
      const tear=spot(x,y,19,5.7,2.85,2.45)
      inner=Math.max(inner,sat(nostril*1.68))
      vascular=.84*spot(x,y,47,-18,24,19)+.61*spot(x,y,5,-29,16,14)+.56*tear
    }
    if(x>65&&z<51)vascular+=smooth(65,84,x)*spot(z,y,8,-17,25,34)
    features[i*4]=lip
    features[i*4+1]=inner
    features[i*4+2]=sat(vascular)
  }
  return features
}

// Periodic stamp atlas: pore height, low frequency perfusion, sparse pigment,
// and fine grain. Mipmaps filter out details below a pixel at normal zoom.
let atlas
const WIDTH=mapSize
function createAtlas(){
  const n=WIDTH,random01=random(79193)
  const bytes=new Uint8Array(n*n*4),pixels=new Float32Array(bytes.length)
  function layer(channel,count,rmin,rmax,dose,contrast){
    for(let i=0;i<count;i++){
      const x=random01()*n,y=random01()*n,r=rmin+random01()*(rmax-rmin)
      const strength=dose*(.48+.52*random01())*(contrast&&random01()>.5?-1:1)
      const angle=Math.PI*random01(),u=Math.cos(angle),v=Math.sin(angle)
      const scale=.87+.94*random01(),extent=Math.ceil(r*1.2)
      for(let j=Math.floor(y)-extent;j<=y+extent;j++)for(let k=Math.floor(x)-extent;k<=x+extent;k++){
        const a=((k-x)*u+(j-y)*v)/r,b=(-(k-x)*v+(j-y)*u)*scale/r
        const d=a*a+b*b
        if(d>=1)continue
        const off=4*(((j+n)%n)*n+(k+n)%n)+channel
        const profile=channel===2?1-smooth(.06,1,d):(1-d)*(1-d)
        pixels[off]+=profile*strength
      }
    }
  }
  layer(0,13800,1.05,2.38,-.47,false)
  layer(0,3800,1.4,3.2,.17,false)
  layer(1,164,14,51,.27,true)
  layer(1,1800,2.8,14,.18,true)
  layer(2,142,2.4,7.8,.91,false)
  layer(2,294,1,3.4,.38,false)
  for(let i=0;i<bytes.length;i+=4){
    bytes[i]=Math.round(sat(.544+pixels[i]+.17*(random01()-.5))*255)
    bytes[i+1]=Math.round(sat(.5+pixels[i+1])*255)
    bytes[i+2]=Math.round(sat(pixels[i+2])*255)
    bytes[i+3]=Math.round(random01()*255)
  }
  return bytes
}
export function complexionUniforms(){
  // Adding another sampler would exceed WebGL's 16-unit minimum. Keep
  // pore detail, the individual face map and body variation in separate layers.
  const data=new Uint8Array(WIDTH*WIDTH*12)
  data.set(atlas??=createAtlas())
  const tex=new T.DataArrayTexture(data,WIDTH,WIDTH,3)
  tex.name='Dermal relief and pigment'
  tex.wrapS=tex.wrapT=T.RepeatWrapping
  tex.generateMipmaps=true
  tex.magFilter=T.LinearFilter
  tex.minFilter=T.LinearMipmapLinearFilter
  tex.anisotropy=4
  tex.needsUpdate=true
  const uniforms={
    eyeClosure:{value:new T.Vector2()},dermis:{value:tex},skinFinish:{value:new T.Vector4()},cosmetics:{value:new T.Vector3()},
    enamelTint:{value:new T.Color()},vermilionTint:{value:new T.Color()},lipFinish:{value:new T.Vector4()},lipBounce:{value:0},lipShelfShade:{value:0},
    lipFilm:{value:new T.Vector2()},lipResponse:{value:new T.Vector2()},lowerLipTint:{value:new T.Color()},lipControls:{value:new T.Vector3()}
  }
  function update(look){
    uniforms.skinFinish.value.set(value(look,'skinTexture'),value(look,'skinRoughness'),value(look,'skinFlush'),value(look,'skinFreckles'))
    uniforms.cosmetics.value.set(value(look,'lipTint'),value(look,'lipGloss'),value(look,'nailTint'))
    uniforms.enamelTint.value.set(look.nailColor??defaults.nailColor)
    uniforms.vermilionTint.value.set(look.lipColor??defaults.lipColor)
    uniforms.lowerLipTint.value.set(look.lipLowerColor??defaults.lipLowerColor)
    uniforms.lipFilm.value.set(look.faceFidelity===true?1:0,value(look,'lipWetness'))
    uniforms.lipResponse.value.set(value(look,'lipScattering'),value(look,'lipDefinition'))
    uniforms.lipControls.value.set(value(look,'lipLowerMix'),look.lipMap!=null?1:0,value(look,'lipMapStrength'))
    uniforms.lipBounce.value=value(look,'lipBounce')
    uniforms.lipShelfShade.value=look.lipMap?sat((look.lowerLipShade||0)*.01):0
    uniforms.lipFinish.value.set(value(look,'lipGradient'),value(look,'lipFine'),value(look,'lipFeather'),value(look,'lipCorners'))
  }
  update(defaults)
  return {uniforms,update,dispose:()=>tex.dispose()}
}

// The UV baker and shaded viewer share the albedo calculation. Skin detail is
// sampled in undeformed 3D template space, so it follows identity and motion.
export const dermisGLSL=`
uniform highp sampler2DArray dermis;
uniform vec4 skinFinish;
uniform vec3 cosmetics,enamelTint,vermilionTint;
${lipGLSL}
varying vec4 vFeatures;
vec4 complexionSample(vec3 p) {
  vec3 gradient=abs(cross(dFdx(p),dFdy(p)));
  gradient/=max(1.e-12,max(max(gradient.x,gradient.y),gradient.z));
  vec3 w=gradient*gradient;
  w*=w;
  w/=max(.00001,w.x+w.y+w.z);
  vec3 st=p*20.8;
  return texture(dermis,vec3(st.zy+.13,0.))*w.x + texture(dermis,vec3(st.xz-.61,0.))*w.y + texture(dermis,vec3(st.xy,0.))*w.z;
}
${lidGLSL}
// The lip seal and nostrils share vFeatures.y. Keep contact color at the
// lips only. The nasal mask locates tissue, not the depth of its shadow.
float nasalRegion(vec3 p,float visibility){
  float nose=smoothstep(1.554,1.560,p.y)*(1.-smoothstep(1.570,1.580,p.y))
    *(1.-smoothstep(.015,.025,abs(p.x)))*smoothstep(.100,.108,p.z);
  return nose*max(1.-smoothstep(.55,.95,visibility),smoothstep(.05,.97,vFeatures.y));
}
vec3 complexionColor(vec3 color,vec3 p,vec4 detail,float separateAO,float lipPigment){
  float nail=smoothstep(.13,.83,vFeatures.w);
  color*=1.+skinFinish.x*((detail.r-.5)*.088+(detail.a-.5)*.04);
  color*=lidColour(p,detail);
  color=colourLips(color,p,detail,separateAO,lipPigment);
  color=mix(color,color*vec3(1.025,.953,.945)+vec3(.015,.007,.006),nail);
  color=mix(color,enamelTint,nail*cosmetics.z);
  float seal=(1.-smoothstep(1.554,1.560,p.y))*vFeatures.y;
  color*=1.-.365*seal*(1.-separateAO);
  return color;
}
float complexionRoughness(vec3 p,vec4 detail){
  float central=(1.-smoothstep(.012,.038,abs(p.x)))*smoothstep(.083,.111,p.z)*smoothstep(1.545,1.585,p.y);
  float rough=.344+.389*skinFinish.y-.039*central+.032*vFeatures.z;
  rough+=skinFinish.x*(.087*(detail.g-.5)+.13*(.52-detail.r));
  float wet=1.-smoothstep(.07,.86,abs(vLipBand.y));
  float polish=.51-.236*cosmetics.y-.032*wet+.036*smoothstep(.0,.32,vLipBand.y);
  rough=mix(rough,polish,lipBorder(p)*(.68+.32*wet));
  rough=mix(rough,.431-.196*cosmetics.z,smoothstep(.12,.78,vFeatures.w));
  vec3 duct=(vec3(abs(p.x),p.y,p.z)-vec3(.0196,1.6057,.1045))*vec3(317.,559.,455.);
  rough=mix(rough,.235,exp(-dot(duct,duct)));
  rough=mix(rough,.318,wetMargin(p));
  return mix(rough,.86,vFeatures.y);
}`
