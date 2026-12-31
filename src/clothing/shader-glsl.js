import {pullContourGLSL} from './pull-contour.js'
import {tearGLSL,applyTearsGLSL} from './shader-tears.js'
import {stockingFoldsGLSL} from './shader-folds.js'
import {twillSurface} from './shader-twill.js'
// The signed and absolute means have the same edge weights. Recover both
// contributions without cancelling shortening against extension.
const knitResponse=/* glsl */`
vec2 knitAmounts(float mean,float magnitude){
  return .5*(max(abs(mean),magnitude)+vec2(mean,-mean));
}
// Keep in sync with knitCoverage in shader-settings.js for portable maps.
float knitCoverage(vec2 cover,float foot,float stretchPct,vec2 amounts){
  #ifdef CLOTH_STOCKING
  // The slider marks the midpoint of the leg response. Ease the shoulders
  // of a sheer veil and retain the opaque yarn floor in a dense knit.
  float ratio=.5*amounts.x/(stretchPct*.01);
  float t=min(1.,ratio);
  const float shoulder=.12;
  float u=min(1.,min(t,1.-t)/shoulder);
  float side=shoulder*u*u*u*(1.-.5*u)/(1.-shoulder);
  float clear=t<shoulder?side:t>1.-shoulder?1.-side:(t-.5*shoulder)/(1.-shoulder);
  float dense=smoothstep(.45,.76,cover.x);
  float leg=cover.x*(1.-mix(clear,.28*smoothstep(0.,1.,t),dense));
  float reinforced=cover.y*exp2(-.4*ratio);
  float density=mix(leg,reinforced,foot);
  #else
  float coverage=mix(cover.x,cover.y,foot);
  float span=stretchPct*.01*(1.+.6*foot);
  float thinning=amounts.x/(amounts.x+span)*(.84-.44*coverage)*(1.-.32*foot);
  float density=coverage*(1.-thinning);
  #endif
  return min(1.,density*(1.+.3*min(1.,amounts.y/.22)));
}
float knitSeparation(float liftM){
  return smoothstep(.001,.012,liftM);
}
`

// Reuse the renderer's own depth and point-light distance packing.
export function knitShadowShader({vertexShader,fragmentShader}){
  const varying='varying vec4 vKnitState; varying vec2 vKnitUV; varying float vKnitFoot; uniform vec4 knitOptions;\n'
  return {
    vertexShader:varying+'attribute float lift, damage, foot, strain, knitMagnitude;\n'+vertexShader.replace(
      '#include <begin_vertex>',`#include <begin_vertex>
      vKnitState=vec4(lift,damage,strain,knitMagnitude);
      vKnitUV=mat2(knitOptions.z,knitOptions.w,-knitOptions.w,knitOptions.z)*uv;
      vKnitFoot=foot;`),
    fragmentShader:varying+'#define CLOTH_STOCKING\n'+knitResponse+`
      uniform vec4 knitDensity;
      uniform bool knitMaskSet, knitOpacitySet;
      uniform sampler2D knitMask, knitOpacity;
    `+fragmentShader.replace(
      '#include <alphatest_fragment>',`
      if(knitDensity.x<=0.)discard;
      float foot=knitMaskSet?texture2D(knitMask,vKnitUV).r:max(knitOptions.x,vKnitFoot);
      float mapped=knitOpacitySet?texture2D(knitOpacity,vKnitUV).r:1.;
      float gap=knitSeparation(vKnitState.x);
      if(gap<=0.||vKnitState.y>=.82)discard;
      vec2 amounts=knitAmounts(vKnitState.z,vKnitState.w)*knitOptions.y;
      float density=knitCoverage(knitDensity.yz,foot,knitDensity.w,amounts);
      float pathLength=mix(1.,.42,smoothstep(.002,.065,vKnitState.x));
      float alpha=mapped*knitDensity.x*(1.-pow(max(1.-density,.00001),pathLength));
      alpha*=gap*.62*(1.-smoothstep(.34,.82,vKnitState.y));
      // The studio's soft PCF filter spans three shadow texels per axis.
      // Give every 3×3 footprint all nine thresholds exactly once. Sampling
      // this pattern in stretched yarn UVs casts moving diamonds on the skin.
      vec2 cell=floor(gl_FragCoord.xy);
      float rank=3.*mod(cell.x+cell.y,3.)+mod(cell.x+2.*cell.y,3.);
      if(alpha*9.<=rank+.5)discard;`)
  }
}

// Material UVs are in metres at rest. The rendering mesh carries signed
// elongation, damage, normalized contact and physical lift from the solver.
// No frame-dependent noise: glints and broken rows move with their yarn.
const varyings=/* glsl */`
#ifdef CLOTH_TWILL
varying vec3 vPleatGrain;
#endif
varying float vOcclusion;
#ifdef CLOTH_LAYER_CONTACT
varying float vLayerContact;
#endif
varying vec3 vAnkleRest;
#ifdef CLOTH_TEAR
varying vec3 vTearSupport;
#endif
varying float vWaleStrain;
#ifdef CLOTH_KNIT
varying float vKnitMagnitude;
#endif
varying vec2 vFabricUV;
varying vec4 vFabricState;
varying vec4 vFabricRegion;
`
function declarations(fields,options){
  const types={color:'vec3',boolean:'bool',number:'float',texture:'sampler2D'}
  const lines=['uniform int g_kind, g_diagnostic;','uniform float g_regionFoot, g_legOpacity;','uniform bool g_regionBand, g_ribbon;']
  options.forEach(([id],i)=>lines.push('const int FAB_'+id.toUpperCase()+' = '+i+';'))
  for(const [key,field] of fields){
    if(['color','roughness','metalness','opacity'].includes(key))continue
    lines.push('uniform '+types[field.type]+' g_'+key+';')
    if(field.type==='texture')lines.push('#ifdef CLOTH_MAP_'+key,'uniform bool g_'+key+'Set;','#else','const bool g_'+key+'Set=false;','#endif')
  }
  return lines.join('\n')+'\n'
}
const functions=/* glsl */`
#ifdef CLOTH_KNIT
${knitResponse}
#endif
#if defined(CLOTH_TWILL) || defined(CLOTH_COUTURE)
uniform sampler2D g_twill;
#endif
#ifdef CLOTH_WOOL
uniform sampler2D g_woolLoops;
#endif
#ifdef CLOTH_TEXTILE
uniform sampler2D g_textile;
#endif
uniform bool g_builtinWeave;
#ifdef CLOTH_SWATCH
uniform sampler2D g_swatch;
uniform bool g_swatchSet;
uniform vec4 g_sampleProperties;
#endif
float clothRandom(vec2 q){
  vec3 p=fract(q.xyx*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float clothResolved(vec2 coord){
  vec2 d=fwidth(coord);
  return 1.-smoothstep(.23,.81,max(d.x,d.y));
}
#ifdef CLOTH_STOCKING
// Successive courses interlock half a stitch apart. At a glancing view the
// stitches across the leg disappear before the rows along it do. Filter the
// two frequencies separately so stretching a row still reveals its yarn.
vec3 stockingYarn(vec2 uv){
  vec2 px=fwidth(uv);
  float course=1.-smoothstep(.26,.72,px.y);
  float loop=1.-smoothstep(.26,.72,px.x+.5*px.y);
  vec2 a=uv*6.2831853;
  float stitch=a.x-.5*a.y;
  float bend=sin(stitch)*loop,crest=cos(stitch)*loop;
  float row=a.y+.58*bend;
  float flank=sin(row)*course,top=cos(row)*course;
  return vec3(.11*bend+.075*crest*flank,
              (.145+.052*crest)*flank-.044*bend,
              (.58+.25*crest)*top+.27*crest);
}
#endif
float yarnGlint(vec2 coord,vec2 aspect){
  vec2 cell=floor(coord);
  vec2 center=.5+(vec2(clothRandom(cell),clothRandom(cell+19.))-.5)*vec2(.64,.36);
  vec2 p=(fract(coord)-center)*aspect;
  #ifdef CLOTH_KNIT
    // Each fleck belongs to one loop. Vary its slant and size without
    // changing the sample as a light, camera or leg moves.
    float tilt=(clothRandom(cell+41.)-.5)*1.6*g_pearlRandomness;
    vec2 axis=normalize(vec2(1.,tilt));
    vec2 q=fract(coord)-center;
    p=vec2(dot(q,axis),dot(q,vec2(-axis.y,axis.x)))*aspect;
    p*=1.+.64*g_pearlRandomness*(clothRandom(cell+5.)-.5);
  #endif
  float selected=step(1.-g_pearlGlintDensity,clothRandom(floor(coord)+vec2(3.,55.)));
  return selected*(.32+.68*clothRandom(cell-28.))*exp(-12.*dot(p,p));
}
vec3 clothUnit(vec3 v){
  return v*inversesqrt(max(dot(v,v),1.e-26));
}
mat3 clothFrame(vec3 n, vec2 st){
  vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
  vec2 a=dFdx(st),b=dFdy(st);
  float orient=sign(a.x*b.y-a.y*b.x);
  vec3 warp=(dx*b.y-dy*a.y)*orient;
  warp-=n*dot(warp,n);
  if(dot(warp,warp)<1.e-24)warp=cross(abs(n.y)<.94?vec3(0.,1.,0.):vec3(1.,0.,0.),n);
  warp=clothUnit(warp);
  vec3 weft=cross(n,warp);
  if(dot(weft,dy*a.x-dx*b.x)*orient<0.)weft=-weft;
  return mat3(warp,weft,n);
}
${stockingFoldsGLSL}
${tearGLSL}
float clothPattern(vec2 uv){
  vec2 a=uv*6.2831853;
  float visible=clothResolved(uv);
  if(g_kind==FAB_WOVEN){
    // Irregular yarn colour at two scales, stable in material coordinates.
    vec2 q=uv*vec2(.74,.61);
    vec2 cell=floor(q),w=smoothstep(vec2(0.),vec2(1.),fract(q));
    float fleck=mix(mix(clothRandom(cell),clothRandom(cell+vec2(1,0)),w.x),
                    mix(clothRandom(cell+vec2(0,1)),clothRandom(cell+vec2(1)),w.x),w.y)-.5;
    return visible*(.58*cos(a.x)*cos(a.y)+.24*sin(a.y))+1.45*fleck*clothResolved(q);
  }
  if(g_kind==FAB_RIB)return visible*(.64*cos(a.x)+.36*sin(a.x*2.));
  if(g_kind==FAB_DENIM)return visible*sin(a.x-.5*a.y);
  if(g_kind==FAB_SATIN)return visible*(.8*sin(a.y)+.2*cos(.25*a.x));
  if(g_kind==FAB_LEATHER)return visible*(clothRandom(floor(uv*1.3))-.5);
  if(g_kind==FAB_HOSIERY||g_kind==FAB_SILK||g_kind==FAB_JERSEY){
    // An interlocking pair of sloped loops, with the reverse pass in shadow.
    float arch=.19+.61*cos(a.x);
    return visible*(.53*cos(a.y+arch)+.31*sin(a.x)*sin(a.y-arch)+.16*cos(2.*a.x));
  }
  return visible*(cos(a.x)*cos(a.y)+.28*sin(a.y));
}
float clothLace(vec2 uv){
  vec2 cell=uv*g_laceScale;
  vec2 p=fract(cell)-.5;
  float angle=atan(p.y,p.x+.00001);
  float petal=abs(length(p)-(.282+.1*cos(6.*angle)));
  float edge=min(petal,min(abs(p.x-p.y),abs(p.x+p.y)));
  float thick=.016+.108*g_laceDensity;
  float aa=max(.002,.54*length(fwidth(cell)));
  float pattern=1.-smoothstep(thick-aa,thick+aa,edge);
  return mix(.19+.71*g_laceDensity,pattern,clothResolved(cell));
}
// A damaged loop first thins and loses adjacent courses. As it opens,
// irregular vertical ladders give way to isolated transverse filaments.
vec2 clothRun(vec2 uv,float damage){
  vec2 yarn=uv*vec2(644.,375.);
  yarn.x+=.23*sin(.36*yarn.y)+.41*sin(.071*yarn.y);
  yarn.y+=.16*sin(.47*yarn.x);
  vec2 px=fwidth(yarn);
  vec2 cell=floor(yarn);
  vec2 t=smoothstep(vec2(.08),vec2(.92),fract(yarn));
  float column=mix(clothRandom(vec2(cell.x,17.)),clothRandom(vec2(cell.x+1.,17.)),t.x);
  float row=mix(clothRandom(vec2(29.,cell.y)),clothRandom(vec2(29.,cell.y+1.)),t.y);
  float fine=clothResolved(yarn);
  float d=damage+fine*((column-.5)*.058+(row-.5)*.036);
  float thin=smoothstep(.20,.58,d);
  float opening=smoothstep(.60,.82,d);
  float rim=(1.-smoothstep(.016,.099,abs(d-.584)))*thin;
  float a=clamp(px.y*.6,.04,.4);
  float distanceToRow=abs(fract(yarn.y+.067*sin(1.7*yarn.x))-.5);
  float thread=(1.-smoothstep(.074-a,.074+a,distanceToRow))*smoothstep(.52,.65,row)*fine;
  float trail=smoothstep(.012,.15,damage)*(1.-thin);
  float missing=smoothstep(.12,.74,column);
  float ladder=mix(.47,missing*(.48+.52*row),fine);
  float retain=(1.-thin*(.22+(.5-column)*fine*.28))*(1.-opening);
  retain*=1.-.40*trail*ladder;
  retain+=thread*opening*(1.-smoothstep(.88,1.,damage));
  return vec2(saturate(retain+.24*rim),rim);
}
vec3 clothHeat(float value){
  vec3 low=mix(vec3(.018,.08,.34),vec3(.03,.74,.67),smoothstep(0.,.46,value));
  vec3 high=mix(vec3(1.,.68,.07),vec3(.9,.03,.01),smoothstep(.64,1.,value));
  return mix(low,high,smoothstep(.41,.66,value));
}
vec3 clothAxis;
float clothSheen;
float clothSparkle;
float clothRim;
float clothPearl;
#ifdef CLOTH_STOCKING
float stockingContour;
float stockingFiber;
${pullContourGLSL}
// Select reflective loops independently from the rare, hotter reflections.
// Keep the grain bound to the rest cut. Once a fleck shrinks below a pixel,
// the broad yarn lobe carries its average and the discrete highlight fades.
void stockingPearls(vec2 coord,float grazing,float yarn,float lift,inout vec2 slope,inout float rough){
  float band=smoothstep(min(.95,g_pearlEdgeStart),1.,grazing);
  float edge=max(stockingContour,pow(band,max(.1,g_pearlEdgeWidthPower)));
  float footprint=max(length(dFdx(coord)),length(dFdy(coord)));
  float resolved=1.-smoothstep(1.5,3.,footprint);
  vec2 cell=floor(coord);
  float patchHash=clothRandom(floor(cell/5.));
  float grain=.045*mix(.6,1.3,patchHash)*edge,glint=0.;
  vec2 h=vec2(clothRandom(cell),clothRandom(cell+19.));
  if(resolved>0.&&edge>0.){
    vec2 q=fract(coord)-(.2+.6*h);
    float size=clothRandom(cell+41.);
    float shine=clothRandom(cell-28.);
    float chance=clothRandom(cell+vec2(3.,55.));
    float aspect=clothRandom(cell+vec2(-19.,85.));
    float angle=6.2831853*clothRandom(cell+5.);
    vec2 axis=vec2(cos(angle),sin(angle));
    q=vec2(dot(axis,q),dot(vec2(-axis.y,axis.x),q)*mix(.85,1.65,aspect));
    float radius=.11+.16*size;
    float aa=clamp(.35*footprint,.015,.4);
    float disc=1.-smoothstep(max(0.,radius-aa),radius+aa,length(q));
    disc*=step(mix(.12,.42,patchHash),aspect);
    float bright=mix(1.,.025+2.775*pow4(shine),g_pearlRandomness);
    grain=mix(grain,disc*bright*smoothstep(.0,.025,chance+edge-1.),resolved);
    float count=g_pearlGlintDensity*edge;
    glint=disc*resolved*(.4+.6*size)*smoothstep(.0,.025,shine+count-1.);
  }
  float response=g_pearlStrength*grain*edge;
  float spec=saturate(response*g_pearlSpecularStrength);
  slope+=(h*2.-1.)*.32*max(saturate(response),.7*spec);
  rough=max(.18,rough-.24*max(saturate(response),spec));
  stockingFiber=max(.1,1.+(.63+lift)*yarn);
  clothPearl=g_pearlStrength*(.022+edge*(grain+.035+g_pearlEdgeStrength*stockingContour));
  clothSparkle=g_pearlStrength*g_pearlGlintStrength*edge*glint;
}
#endif
float clothLobe(vec3 h,vec3 n,float shift,float smoothness){
  #ifdef CLOTH_STOCKING
  vec3 strand=clothUnit(clothAxis+n*(shift*.32-dot(clothAxis,n)));
  #else
  vec3 strand=clothUnit(clothAxis+n*(shift*.32));
  #endif
  float q=dot(strand,h);
  float width=mix(7.,135.,smoothness*smoothness);
  return exp(-width*q*q)*pow(saturate(dot(h,n)),2.+5.*smoothness);
}
// Extend the standard light loop after its visibility and shadow sampling.
// Tints, shifts and widths describe separate specular returns from the yarn.
void clothDirect(const in IncidentLight light,const in vec3 p,const in vec3 n,
  const in vec3 view,const in vec3 ccNormal,const in PhysicalMaterial mat,
  inout ReflectedLight reflected){
  RE_Direct_Physical(light,p,n,view,ccNormal,mat,reflected);
  if(clothSheen<=0.&&clothPearl<=0.&&clothRim<=0.&&clothSparkle<=0.)return;
  vec3 h=clothUnit(view+light.direction);
  float diffuseFacing=saturate(dot(light.direction,n));
  #ifdef CLOTH_TEXTILE
    // Broad, dye-tinted highlights across the warp. The nap catches light
    // near the silhouette even as the surface turns away from the key.
    float width=(g_kind==FAB_FINEWOVEN?.62:.28)*(1.-.6*mat.roughness);
    float warp=clothLobe(h,n,.055,width);
    float fuzz=clothRim*(.28+.72*saturate(dot(-light.direction,view)));
    vec3 tint=sqrt(max(vec3(0.),mat.diffuseColor));
    reflected.directSpecular+=light.color*(
      (.029+.075*tint)*warp*clothSheen*diffuseFacing+
      (.012+.035*tint)*fuzz);
    return;
  #endif
  vec3 highlights=g_primaryTint*clothLobe(h,n,g_primaryShift,g_primarySmoothness);
  if(g_secondaryLobe)highlights+=.68*g_secondaryTint*clothLobe(h,n,g_secondaryShift,g_secondarySmoothness);
  #ifdef CLOTH_STOCKING
  // Nylon returns light along the yarn, with a broader reflection as the
  // strand turns away. The visible rim picks up the actual backlight colour.
  float reflectedFace=saturate(dot(h,n));
  float back=saturate(-dot(light.direction,view));
  float wrap=saturate(.5+.5*dot(light.direction,n));
  float hot=pow4(reflectedFace);
  vec3 spec=highlights*(.077*clothSheen*stockingFiber*diffuseFacing);
  float flash=clothSparkle*(.13+.42*hot);
  float pearl=clothPearl*g_pearlSpecularStrength*(.07+.18*hot);
  float contour=.055*stockingContour*g_pearlEdgeStrength*g_pearlStrength;
  spec+=(flash+pearl+contour)*wrap;
  // A light crossing a taut, open course catches the individual yarns.
  float taut=smoothstep(.002,.035,vFabricState.w);
  float fiber=pow2(max(0.,stockingFiber-.56));
  spec+=g_secondaryTint*(.045*clothSheen*taut*wrap*min(fiber,3.));
  spec+=clothRim*g_rimColor*stockingFiber*(.006+.095*back*back)*wrap;
  reflected.directSpecular+=light.color*spec;
  #else
  float pearlHot=pow(saturate(dot(h,n)),12.);
  vec3 reflectedYarn=highlights*(.061*clothSheen)+
    vec3(1.,.926,.94)*clothPearl*(.022*g_pearlSpecularStrength*pearlHot+clothSparkle*(.057+.58*pearlHot));
  float backlit=saturate(-dot(light.direction,view));
  vec3 transmission=clothRim*g_rimColor*(.005+.053*backlit*backlit);
  reflected.directSpecular+=light.color*(reflectedYarn*diffuseFacing+transmission);
  #endif
}
#undef RE_Direct
#define RE_Direct clothDirect
`
const surface=/* glsl */`
  float radiansGrain=radians(g_rotation);
  float sc=sin(radiansGrain),cc=cos(radiansGrain);
  vec2 clothUV=mat2(cc,sc,-sc,cc)*vFabricUV;
  vec2 mapUV=clothUV*g_mapScale;
  #ifdef CLOTH_TWILL
    clothUV=mat2(cc,sc,-sc,cc)*vec2(vPleatGrain.x,vFabricUV.y);
  #endif
  mat3 yarnBasis=clothFrame(normal,clothUV);
  vec3 clothView=isOrthographic?vec3(0.,0.,1.):clothUnit(vViewPosition);
  float clothFace=saturate(dot(normal,clothView));
  float grazing=1.-clothFace;
  float wear=saturate(vFabricState.y);
  float liftM=max(0.,vFabricState.w);
  #ifdef CLOTH_KNIT
  vec2 amounts=g_tensionMode?knitAmounts(vFabricState.x,vKnitMagnitude):vec2(0.);
  float elongation=amounts.x;
  float shortening=amounts.y;
  float separated=knitSeparation(liftM);
  #else
  float elongation=g_tensionMode?max(0.,vFabricState.x):0.;
  float shortening=g_tensionMode?max(0.,-vFabricState.x):0.;
  #endif
  float compression=smoothstep(.023,.21,shortening);
  float draw=smoothstep(.005,.7,elongation);
  vec2 yarnUV=clothUV*vec2(50.,61.)*g_weaveTiling;
  // A second output for renderers that shade broad areas of colour.
  // Keep the cut's map, print and vertex paint. Thread relief, wear
  // and specular finishes continue to affect the physical output only.
  vec3 clothPigment=diffuseColor.rgb;
  float clothRoughness=roughnessFactor;
  float relieved=g_weaveNormalStrength*(1.+draw*g_tensionNormalBoost);
  #ifdef CLOTH_TEXTILE
    // Panel UVs in metres at rest. One repeat spans 32 warp yarns, or
    // twelve knit wales by sixteen courses. Keep the broader mottling
    // independent of stitch size and coherent when the wearer moves.
    float count=g_kind==FAB_BRUSHEDKNIT?12.:32.;
    vec2 tileUV=clothUV*(1000./(g_yarnPitch*count));
    vec4 wash=texture2D(g_textile,clothUV*vec2(4.8,3.6));
    vec4 slub=texture2D(g_textile,clothUV*vec2(25.,9.)+.37);
    float irregularity=g_kind==FAB_BRUSHEDKNIT?.28:.68;
    vec2 drift=irregularity*(vec2(wash.a,slub.a)-.5)/count;
    vec4 thread=texture2D(g_textile,tileUV+drift);
    float pick=thread.b-.5;
    float variation=(wash.a-.5)+.71*(slub.a-.5)+.43*(thread.a-.5);
    float microLoop=2.1*pick+.64*(thread.a-.5);
    vec2 slope=vec2(0.);
    if(!g_weaveNormalMapSet&&!g_normalMapSet)slope=(thread.rg*2.-1.)*relieved;
    if(!g_colorMapSet){
      diffuseColor.rgb*=max(.2,1.+g_dyeVariation*variation);
      if(g_kind==FAB_WASHEDTWILL){
        float worn=smoothstep(.04,.68,.6*variation+.94*pick);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.75,.81,.88),.16*g_dyeVariation*worn);
      }
    }
    if(!g_roughnessMapSet)roughnessFactor+=.13*(thread.a-.5)-.16*pick;
    float nap=g_fiberNap*max(.2,1.+.75*variation);
    diffuseColor.rgb+=(.012+.18*sqrt(diffuseColor.rgb))*nap*grazing*grazing;
  #elif defined(CLOTH_TWILL)
    ${twillSurface}
    clothPigment=mix(clothPigment,g_stripeColor,stripe);
  #elif defined(CLOTH_COUTURE)
    #ifdef CLOTH_INTERLOCK
    // Compact cotton jersey. Resolve opposing loops up close, then fade
    // to the smaller variations in dye retained by the filtered grain.
    vec2 repeatUV=clothUV*g_weaveTiling;
    vec4 grain=texture2D(g_twill,repeatUV*vec2(1.7,4.4));
    vec4 fleck=texture2D(g_twill,repeatUV*.59);
    float nap=.75+.5*grain.a;
    float loop=clothPattern(yarnUV*1.55);
    float microLoop=1.3*loop+2.9*(grain.a-.5)+1.7*(fleck.a-.5);
    vec2 slope=(vec2(loop,clothPattern(yarnUV*1.55+vec2(.25,.3)))*.17+
      (grain.rg-.5)*.38)*relieved;
    roughnessFactor=.29+.68*roughnessFactor+.08*(grain.a-.5);
    diffuseColor.rgb*=vec3(.82,.8,.8);
    diffuseColor.rgb+=nap*(.009+.115*sqrt(diffuseColor.rgb))*pow(grazing,3.2);
    #else
    // Mip-filtered interlaced thread, plus the slower mottling of the
    // dye bath. The fine structure vanishes first as the camera pulls out.
    vec2 yarn=clothUV*g_weaveTiling*vec2(1.84,1.52);
    vec4 batch=texture2D(g_twill,yarn*.173);
    vec4 thread=texture2D(g_twill,yarn+.012*(batch.rg-.5));
    vec4 grain=texture2D(g_twill,yarn*.57+vec2(.3,.1));
    float microLoop=3.2*(thread.b-.5)+2.25*(thread.a-.5)+2.1*(grain.a-.5)+1.5*(batch.a-.5);
    vec2 slope=((thread.rg-.5)*.84+(grain.rg-.5)*.32)*relieved;
    float nap=.6+.3*grain.a+.3*thread.b;
    roughnessFactor=.58+.36*roughnessFactor+.09*(grain.a-.5);
    diffuseColor.rgb*=vec3(.89,.86,.91)*(1.-.08*clothFace);
    diffuseColor.rgb+=(.009+.14*sqrt(diffuseColor.rgb))*nap*pow(grazing,2.6);
    diffuseColor.a*=1.+.38*grazing*grazing*(1.-diffuseColor.a);
    #endif
  #elif defined(CLOTH_WOOL)
    // Rib centres coincide with the raised columns on the physical cut.
    // Yarn dye and the wrist trim remain in rest coordinates while spinning
    // the grain changes the stitch direction independently.
    vec2 mm=clothUV*1000.;
    float hem=vFabricUV.y*1000.;
    float ribScale=g_woolRepeat;
    vec2 stitch=mm/vec2(ribScale,8.*g_woolCourse)*(g_weaveTiling/12.);
    float rib=cos(stitch.x*6.2831853);
    vec2 drift=vec2(sin(stitch.y*3.4+stitch.x),cos(stitch.x*5.1+1.3*stitch.y));
    vec4 yarn=texture2D(g_woolLoops,stitch+.012*drift);
    vec2 heatherUV=stitch*vec2(17.,25.);
    float grain=(clothRandom(floor(heatherUV))-.5)*clothResolved(heatherUV);
    float relief=clothResolved(stitch)*sin(stitch.x*6.2831853);
    vec2 slope=(1.12*(yarn.rg*2.-1.)+vec2(.34*relief,0.))*relieved;
    float groove=1.-smoothstep(.04,.27+fwidth(rib),abs(rib+.13));
    float microLoop=1.59*(yarn.b-.725)+.056*rib-.31*groove;
    float haze=yarn.a-.35;
    float fibers=1.+.72*g_woolHeather*grain+.65*g_woolFuzz*haze;
    if(g_woolGradient){
      float fade=pow(smoothstep(0.,g_woolFade,hem),.76);
      diffuseColor.rgb=mix(g_woolHemColor,diffuseColor.rgb,fade);
    }
    if(g_woolStripe){
      float aa=max(.12,.55*fwidth(hem));
      float edge=abs(hem-g_woolStripeOffset+.63*(yarn.b-.65))-.5*g_woolStripeWidth;
      diffuseColor.rgb=mix(diffuseColor.rgb,g_woolStripeColor,1.-smoothstep(-aa,aa,edge));
    }
    clothPigment=diffuseColor.rgb;
    diffuseColor.rgb*=max(.12,fibers);
    float nap=g_woolFuzz*(.68+.58*yarn.a)*grazing*grazing;
    diffuseColor.rgb+=nap*(.046+.30*sqrt(diffuseColor.rgb));
  #elif defined(CLOTH_STOCKING)
    vec2 slope;
    float microLoop;
    if(g_builtinWeave&&g_weaveNormalMapSet){
      // The normal tile holds 51 by 58 pairs of crossed yarns. Follow
      // the garment's rest grain even while the pinch fans it open.
      vec2 thread=texture2D(g_weaveNormalMap,clothUV*vec2(1.04,.72)*g_weaveTiling).rg*2.-1.;
      slope=thread*g_weaveNormalStrength;
      microLoop=dot(thread,vec2(.63,1.12));
    }else{
      vec3 stitch=stockingYarn(yarnUV);
      microLoop=stitch.z;
      slope=stitch.xy*relieved;
    }
  #else
    // The narrow satin weave runs much finer than the decorative rib.
    // Suppress broad periodic stripes along the pinched bow and tails.
    if(g_ribbon&&g_kind==FAB_SATIN)yarnUV*=vec2(2.3,2.8);
    float microLoop=clothPattern(yarnUV);
    vec2 slope=vec2(microLoop,clothPattern(yarnUV+vec2(.23,.36)))*(.136*relieved);
  #endif
  if(g_weaveNormalMapSet&&!g_builtinWeave)slope+=(texture2D(g_weaveNormalMap,clothUV*g_weaveTiling).xy*2.-1.)*relieved;
  if(g_normalMapSet)slope+=texture2D(g_normalMap,mapUV).xy*2.-1.;
  #ifndef CLOTH_TWILL
  // Stripes follow the rest cut so they fold with the pleats. Filter at a
  // pixel footprint and retain a fine stitched thread along the turned hem.
  if(g_kind==FAB_WOVEN&&g_stripedHem){
    float h=vFabricUV.y*1000.;
    float aa=max(.16,.5*fwidth(h));
    float d=h-g_stripeOffset-.5*g_stripeWidth;
    float border=min(abs(d),abs(d-g_stripeWidth-g_stripeGap))-.5*g_stripeWidth;
    float stripe=1.-smoothstep(-aa,aa,border);
    float stitch=1.-smoothstep(.3,.3+aa,abs(h-1.4));
    float thread=.5+.5*cos(2180.*vFabricUV.x)*clothResolved(vFabricUV*347.);
    clothPigment=mix(clothPigment,g_stripeColor,stripe);
    diffuseColor.rgb=mix(diffuseColor.rgb,g_stripeColor,clamp(stripe+.45*stitch*thread,0.,1.));
  }
  #endif
  #ifdef CLOTH_TOPSTITCH
  {
    float mm=vFabricRegion.z*1000.;
    float aa=max(.08,.55*fwidth(mm));
    float lip=exp(-mm/1.4);
    float line=1.-smoothstep(.36-aa,.36+aa,abs(mm-3.));
    float run=(vFabricUV.x+vFabricUV.y)*320.;
    float thread=.5+.5*cos(6.2831853*run)*(1.-smoothstep(.15,.6,fwidth(run)));
    diffuseColor.rgb*=1.-.32*lip+line*(.46*thread-.45);
  }
  #else
  if(g_kind==FAB_WOVEN&&vFabricRegion.z<.08){
    float waistMm=vFabricRegion.z*1000.;
    float softness=max(.23,fwidth(waistMm)*.55);
    float lip=1.-smoothstep(33.-softness,33.+softness,waistMm);
    float line=1.-smoothstep(.23,.55+softness,min(abs(waistMm-32.5),abs(waistMm-1.)));
    float piping=exp(-.45*abs(waistMm-35.));
    diffuseColor.rgb*=1.-.11*lip-.53*line-.29*piping;
    slope.y+=.14*line-.16*piping;
  }
  #endif
  if(g_colorMapSet){
    vec3 printColor=texture2D(g_colorMap,mapUV).rgb;
    clothPigment*=printColor;
    diffuseColor.rgb*=printColor;
  }
  if(g_opacityMapSet)diffuseColor.a*=texture2D(g_opacityMap,mapUV).r;
  #ifdef CLOTH_RIGID_SHOE_CUTOUT
    // Opacity is evaluated here, after the stock three.js alpha-test chunk.
    // Preserve the mask silhouette but write depth for fully covered leather.
    if(g_opacityMapSet&&diffuseColor.a<.5)discard;
    diffuseColor.a=1.;
  #endif
  if(g_roughnessMapSet){
    float finish=texture2D(g_roughnessMap,mapUV).r;
    clothRoughness*=finish;
    roughnessFactor*=finish;
  }
  vec2 restSlope=vec2(0.);
  if(g_baseWrinkleMapSet)restSlope=texture2D(g_baseWrinkleMap,mapUV).xy*2.-1.;
  float tuck=0.;
  #ifdef CLOTH_STOCKING_FOLDS
    if(g_tensionMode&&g_wrinkleStrength>0.){
      vec2 folds=stockingFolds(shortening,elongation,liftM);
      slope+=mat2(cc,sc,-sc,cc)*folds;
      tuck=min(1.,.7*length(folds));
      diffuseColor.rgb*=1.-.13*tuck;
    }
    restSlope*=1.-smoothstep(.001,.014,liftM);
    diffuseColor.rgb*=max(.04,1.+microLoop*g_weaveContrast);
  #else
  // Compressed courses gather into short creases across the direction of pull.
  // A few local, interrupted ridges on gathered cloth. Uniform compression
  // over a whole garment should never generate parallel contour stripes.
  vec2 wrinkleUV=clothUV*vec2(14.,102.);
  float bandPhase=wrinkleUV.y+.27*sin(3.3*wrinkleUV.x+wrinkleUV.y*.17)+.25*cos(2.1*wrinkleUV.x-wrinkleUV.y*.34);
  float gathered=smoothstep(.07,.91,sin(.71*bandPhase+1.3*wrinkleUV.x)*cos(.19*bandPhase-2.8*wrinkleUV.x));
  float localSlope=sin(6.2831853*bandPhase)+.38*cos(10.9*bandPhase);
  float fold=localSlope*clothResolved(wrinkleUV)*gathered;
  vec2 foldSlope=vec2(fold*.17,fold);
  float foldWeight=compression;
  if(g_wrinkleMapSet)foldSlope=texture2D(g_wrinkleMap,mapUV).xy*2.-1.;
  if(g_tensionMode&&(g_kind==FAB_HOSIERY||g_kind==FAB_SILK)){
    float h=abs(vAnkleRest.y);
    float zone=smoothstep(-12.,22.,vAnkleRest.z)*smoothstep(58.,73.,h)*(1.-smoothstep(110.,128.,h));
    float ease=(1.-smoothstep(.002,.092,vWaleStrain))*(1.-smoothstep(.001,.014,liftM))
              *(1.-smoothstep(.035,.22,elongation));
    restSlope*=mix(1.,ease,zone);
    foldWeight=mix(compression,smoothstep(.018,.235,-vWaleStrain)*ease,zone);
  }
  slope+=foldSlope*foldWeight*(.017*g_wrinkleStrength);
  diffuseColor.rgb*=max(.04,1.+microLoop*g_weaveContrast-.068*foldWeight*abs(fold));
  #endif
  slope+=restSlope*(1.-draw)*(.017*g_wrinkleStrength);
  clothRim=0.;
  clothSheen=0.;
  clothSparkle=0.;
  clothPearl=0.;
  #ifdef CLOTH_TEXTILE
    clothSheen=g_specularStrength*(1.-.32*draw)*max(.2,1.+.72*pick);
    clothRim=nap*grazing*grazing;
  #endif
  if(g_regionBand){
    // A folded lip and inset line of stitching follow the cut (including
    // tilted bands) independently of material rotation or pattern scale.
    float dist=vFabricRegion.z;
    float aa=max(.00004,.6*fwidth(dist));
    float piping=1.-smoothstep(.00078-aa,.00078+aa,dist);
    float stitch=1.-smoothstep(.00023-aa,.00023+aa,abs(dist-.0021));
    float loops=cos(1570.*vFabricUV.x)*clothResolved(vFabricUV*250.);
    diffuseColor.rgb*=1.-.37*piping+.36*stitch*(.72+.28*loops);
    slope.y+=.13*piping-.075*stitch;
  }
  if(g_kind==FAB_LACE)diffuseColor.a*=clothLace(clothUV);
  if(g_kind==FAB_VELVET)diffuseColor.rgb*=.69+1.15*grazing*grazing;
  if(g_kind==FAB_DENIM)diffuseColor.rgb+=vec3(.041,.044,.047)*max(0.,microLoop);
  #if CLOTH_HOSIERY_SURFACE
  if(g_kind==FAB_SILK){
    vec2 detailUV=clothUV*g_detailTiling;
    if(g_detailNormalSet)slope+=(texture2D(g_detailNormal,detailUV).xy*2.-1.)*g_detailNormalPower;
    if(g_detailOcclusionSet)diffuseColor.rgb*=mix(1.,texture2D(g_detailOcclusion,detailUV).r,g_detailOcclusionPower);
    if(g_emissionMapSet)totalEmissiveRadiance+=texture2D(g_emissionMap,clothUV*g_emissionTiling).rgb*g_emissionColor*g_emissionPower;
  }
  if(g_kind==FAB_HOSIERY||g_kind==FAB_SILK){
    float clearAtStretch=1.;
    float coverage=1.;
    if(g_kind==FAB_HOSIERY){
      float footWeight=max(vFabricRegion.x,g_regionFoot);
      if(g_footMaskSet)footWeight=texture2D(g_footMask,mapUV).r;
      #ifdef CLOTH_KNIT
        coverage=knitCoverage(vec2(g_frostBodyCoverage,g_frostFootCoverage),footWeight,g_thinningStretch,amounts);
      #else
        coverage=mix(g_frostBodyCoverage,g_frostFootCoverage,footWeight);
      #endif
      // The knit bridges the space between toes. Where air separates yarn
      // from skin, transmitted detail softens and adjacent rows cast shade.
      // This is a rest gap in metres. Pulling still opens the weave below.
      float bridge=smoothstep(.0006,.006,vFabricRegion.w);
      coverage*=1.+.09*bridge;
      diffuseColor.rgb*=1.-.11*bridge;
      clearAtStretch=g_frostClearAtStretch;
      #ifdef CLOTH_STOCKING
      stockingContour=stockingEdge(clothFace,liftM);
      stockingPearls(clothUV*g_pearlGrainScale,grazing,microLoop,smoothstep(.002,.04,liftM),slope,roughnessFactor);
      // Stretch removes the veil between yarns. The remaining filaments
      // retain their matte finish even where the gaps have become large.
      float matte=max(coverage,(1.-footWeight)*sqrt(g_frostBodyCoverage)*draw);
      roughnessFactor=mix(roughnessFactor,1.-g_frostMatteSmoothness,.21*matte);
      #else
      float angle=pow(grazing,2.8);
      float boundary=saturate(fwidth(footWeight)*g_frostBoundaryWidth+fwidth(draw)*g_frostBoundaryWidth+angle);
      coverage*=1.+.095*g_frostBoundaryStrength*boundary;
      roughnessFactor=mix(roughnessFactor,1.-g_frostMatteSmoothness,.21*coverage);
      vec2 grainUV=clothUV*g_pearlGrainScale;
      float grainVisibility=clothResolved(grainUV);
      vec2 grainCell=floor(grainUV);
      float grain=clothRandom(grainCell),randomness=grainVisibility*g_pearlRandomness;
      float edge=pow(saturate((grazing-g_pearlEdgeStart)/max(.001,1.-g_pearlEdgeStart)),g_pearlEdgeWidthPower);
      float pull=4.*smoothstep(0.,g_pearlPullEdgeWidth,liftM)*(1.-smoothstep(0.,g_pearlPullEdgeWidth,liftM));
      #ifdef CLOTH_KNIT
        float contour=saturate(fwidth(separated)*g_frostBoundaryWidth);
        pull=max(pull,contour*(.3+.7*edge));
      #endif
      clothPearl=g_pearlStrength*(1.+(grain-.5)*randomness)*(1.+g_pearlEdgeStrength*(edge+pull));
      // Foreshortening compresses several rows into one pixel on the
      // instep. Fade to the combined reflection of nearby yarns there,
      // maintaining sparse highlights anchored to the garment at both scales.
      vec2 wideGrain=grainUV*vec2(.79,.34);
      float wideVisibility=clothResolved(wideGrain)*footWeight;
      float wideSparkle=.84*wideVisibility*yarnGlint(wideGrain,vec2(2.6,1.98));
      clothSparkle=g_pearlGlintStrength*mix(.56,1.38,footWeight)*mix(wideSparkle,yarnGlint(grainUV,vec2(2.14,1.)),grainVisibility);
      #ifndef CLOTH_KNIT
        diffuseColor.rgb+=clothPearl*vec3(.012,.009,.013)*(edge+pull);
      #endif
      #endif
    }
    if(g_regionFoot>.5&&g_legOpacity>=0.&&vFabricRegion.y>=0.){
      float opacityMix=smoothstep(0.,1.,vFabricRegion.y);
      float localOpacity=mix(g_legOpacity,opacity,opacityMix);
      diffuseColor.a=opacity>0.?diffuseColor.a*(localOpacity/opacity):0.;
    }
    roughnessFactor=mix(roughnessFactor,max(.67,roughnessFactor),vFabricRegion.x);
    #ifdef CLOTH_STOCKING
    float loopDensity=(mix(.075,.056,vFabricRegion.x)+.32*draw)*microLoop;
    #else
    float loopDensity=mix(.12,.07,vFabricRegion.x)*microLoop;
    #endif
    #ifdef CLOTH_KNIT
    float density=coverage*(1.+.099*tuck+loopDensity);
    #ifndef CLOTH_STOCKING
      density*=1.-.22*separated;
    #endif
    // The two-pass transparent path reverses winding for its back draw.
    // Settled knit uses one pass with the usual front-facing convention.
    #ifdef FLIP_SIDED
      diffuseColor.a*=.68*separated;
    #else
      if(!gl_FrontFacing)diffuseColor.a*=.68*separated;
    #endif
    #else
    float density=coverage*(1.+.32*compression+.099*tuck+loopDensity)/(1.+clearAtStretch*elongation*1.6);
    #endif
    // Longer optical path through the yarn at grazing angles. Zero coverage
    // stays truly transparent and the opacity control remains an upper bound.
    float pathLength=1./(.46+.54*clothFace);
    #ifdef CLOTH_STOCKING
    // A long pull reduces optical depth continuously, while the folded
    // silhouette sees several strands in projection. The fitted allowance
    // and the gap between toes do not count as a pull.
    float detached=smoothstep(.002,.065,liftM);
    #ifndef CLOTH_KNIT
      detached*=smoothstep(0.,.06,elongation);
    #endif
    pathLength*=mix(1.,.42,detached);
    float veil=1.-pow(1.-clamp(density,0.,.99999),pathLength);
    float grazingFade=1.-smoothstep(.025,.18,clothFace);
    veil*=1.-.55*grazingFade*(1.-smoothstep(.003,.02,liftM));
    float boundary=smoothstep(0.,1.,stockingContour)*g_frostBoundaryStrength;
    diffuseColor.a*=mix(veil,1.,.22*boundary*saturate(4.*density));
    #else
    diffuseColor.a*=1.-pow(1.-clamp(density,0.,.99999),pathLength);
    #endif
  }
  #endif
  if(g_kind==FAB_SATIN||g_kind==FAB_VELVET||g_kind==FAB_HOSIERY||g_kind==FAB_SILK){
    float noiseRim=1.;
    if(g_rimNoiseSet)noiseRim=texture2D(g_rimNoise,clothUV*g_rimNoiseTiling).r;
    clothRim=pow(grazing,g_rimPower)*noiseRim*g_rimTransmission;
    clothSheen=g_specularStrength*(1.-.47*draw);
    if(g_ribbon&&g_kind==FAB_SATIN&&!g_regionBand){
      float grain=clothRandom(floor(clothUV*2600.))-.5;
      float edge=vFabricRegion.z;
      float pixel=max(.00004,.58*fwidth(edge));
      float roll=1.-smoothstep(.00048-pixel,.00048+pixel,edge);
      slope.y+=.29*roll;
      diffuseColor.rgb*=1.+.24*grain*clothResolved(clothUV*1900.);
      // Broad anisotropic return across the fan and finer along the ends.
      float nap=pow(saturate(dot(normal,clothView)),8.);
      float gloss=smoothstep(.8,1.,clothSheen);
      float threads=clothResolved(clothUV*vec2(440.,1350.))*sin(8482.*clothUV.y);
      diffuseColor.rgb*=.84+.09*threads;
      diffuseColor.rgb+=.035*roll*(.6+nap);
      clothSheen*=1.+.26*roll;
      diffuseColor.rgb+=mix(.018,.096,gloss)*nap*clothSheen*g_primaryTint;
    }
    if(g_kind==FAB_HOSIERY||g_kind==FAB_SILK){
      #ifdef CLOTH_STOCKING
      clothSheen*=(1.25-.52*vFabricRegion.x)*(1.+1.5*smoothstep(.003,.036,liftM));
      clothRim*=1.-.21*vFabricRegion.x;
      #else
      clothSheen*=1.25-.94*vFabricRegion.x;
      clothRim*=1.-.54*vFabricRegion.x;
      #endif
    }
  }
  #ifdef CLOTH_COUTURE
    clothSheen*=.15*nap;
    clothRim*=.32;
  #endif
  ${applyTearsGLSL}
  #ifdef CLOTH_TEAR
    if(g_tearRange.y>g_tearRange.x)wear=vTearSupport.x;
  #endif
  vec2 run=clothRun(clothUV,wear);
  diffuseColor.a*=run.x;
  diffuseColor.rgb*=1.-.56*run.y;
  slope.x+=.35*run.y;
  if(g_diagnostic==0){
    #ifdef OPAQUE
      if(run.x<.48)discard;
    #else
      if(diffuseColor.a<.003)discard;
    #endif
  }
  #ifdef CLOTH_SWATCH
    float cavity=1.;
    if(g_swatchSet){
      // Physical repeat in panel space. Break up larger leather creases
      // without breaking the grain across stretched triangles or animated folds.
      vec2 sampleUV=clothUV/g_sampleProperties.x;
      if(g_kind==FAB_LEATHER){
        sampleUV+=.17*sin(2.19*sampleUV.yx+sin(3.7*sampleUV.xy));
      }
      vec4 grainTile=texture2D(g_swatch,sampleUV);
      #ifdef CLOTH_BUNDLES
        // Low-frequency yarn bundles survive minification of the individual
        // strands. The same UV and grain orientation keep them on the cut.
        vec4 bundle=texture2D(g_swatch,sampleUV*vec2(.347,.403)+vec2(.61,.29));
        grainTile.rg+=.18*(bundle.rg-.5);
        grainTile.b+=.16*(bundle.b-.5);
        if(!g_colorMapSet)diffuseColor.rgb*=1.+.18*(bundle.a-.91);
      #endif
      if(!g_normalMapSet&&!g_weaveNormalMapSet)
        slope+=(grainTile.rg*2.-1.)*g_sampleProperties.y;
      if(!g_roughnessMapSet)
        roughnessFactor+=(grainTile.b-.5)*g_sampleProperties.z;
      cavity=mix(1.,grainTile.a,g_sampleProperties.w);
      // Preserve dye midtones. The deep parts of the weave catch less
      // light. Direct highlights still follow the perturbed normal.
      diffuseColor.rgb*=1.+.56*(cavity-1.+.09*g_sampleProperties.w);
    }
  #endif
  normal=clothUnit(yarnBasis*vec3(slope*g_normalStrength,1.));
  #ifdef CLOTH_TEXTILE
    clothAxis=yarnBasis[1];
  #else
    clothAxis=g_strandTangent?yarnBasis[0]:yarnBasis[1];
  #endif
  roughnessFactor=clamp(roughnessFactor,.06,1.);
`
const overlays=/* glsl */`
  float textileAccess=g_occlusionMapSet?texture2D(g_occlusionMap,mapUV).r:1.;
  #ifdef CLOTH_SWATCH
    float localExposure=cavity*textileAccess;
  #else
    float localExposure=textileAccess;
  #endif
  outgoingLight-=(1.-localExposure)*(reflectedLight.indirectDiffuse+.45*reflectedLight.indirectSpecular);
  #ifdef CLOTH_TWILL
    outgoingLight*=twillShade;
  #endif
  #ifdef CLOTH_STOCKING
    // Preserve the reflected light on a transparent, detached strand.
    // Three blends the entire fragment by alpha. Return part of the
    // specular term independently, fading it away in the open gaps.
    float freeYarn=smoothstep(.001,.038,liftM);
    float reflectance=min(.86,diffuseColor.a*(1.+2.35*freeYarn));
    float extra=max(0.,reflectance-diffuseColor.a);
    vec3 reflection=reflectedLight.directSpecular+reflectedLight.indirectSpecular;
    outgoingLight+=reflection*extra/max(.01,diffuseColor.a);
  #endif
  if(vOcclusion>0.){
    outgoingLight*=1.-.76*vOcclusion;
    diffuseColor.a+=.62*vOcclusion*(1.-diffuseColor.a)*min(1.,diffuseColor.a*3.);
  }
  #ifdef CLOTH_LAYER_CONTACT
    // A near layer blocks a far larger fraction of the hemispheric fill
    // than of a directional key. Keep the shape of the direct highlight.
    vec3 baseLight=reflectedLight.indirectDiffuse+reflectedLight.indirectSpecular;
    vec3 fraction=baseLight/(baseLight+reflectedLight.directDiffuse+reflectedLight.directSpecular+.00001);
    outgoingLight*=1.-vLayerContact*(.39+.60*fraction);
    #ifdef CLOTH_STOCKING
      // The leg seen through an open knit receives the same shade. Never
      // turn fully open stitches into a solid silhouette.
      diffuseColor.a+=.62*vLayerContact*(1.-diffuseColor.a)*smoothstep(.0,.55,diffuseColor.a);
    #endif
  #endif
  if(g_diagnostic!=0){
    float heat=g_diagnostic==1?.44+vFabricState.x*1.7:g_diagnostic==2?vFabricState.z:vFabricState.y;
    outgoingLight=clothHeat(saturate(heat))*(.63+.37*clothFace);
    diffuseColor.a=1.;
  }
`
// A packed ORM image keeps roughness in green (occlusion is already read from
// red). Applied after installFabric, so other programs keep their text.
export function readOrmRoughness(shader){
  shader.fragmentShader=shader.fragmentShader.replace('texture2D(g_roughnessMap,mapUV).r','texture2D(g_roughnessMap,mapUV).g')
}
export function installFabric(shader,uniforms,fields,options){
  // Optional inputs for a viewport lighting model. The renderer needs
  // no knowledge of fabric types, library IDs, or diagnostic modes.
  shader.surfaceInputs={
    pigment:'clothPigment',roughness:'clothRoughness',
    access:'clothAccess',lit:'g_diagnostic==0'
  }
  Object.assign(shader.uniforms,uniforms)
  shader.vertexShader=varyings+`
    #ifdef CLOTH_TWILL
      attribute vec3 pleatGrain;
    #endif
    #ifdef CLOTH_KNIT
      attribute float knitMagnitude;
    #endif
    #ifdef CLOTH_LAYER_CONTACT
      attribute vec2 layerContact;
    #else
      attribute float occlusion;
    #endif
    attribute vec3 ankleRest;
    #ifdef CLOTH_TEAR
      attribute vec3 tearSupport;
    #endif
    attribute float waleStrain, strain, damage, contact, lift, foot, footBlend, edgeDistance, toeClearance;
  `+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
    #ifdef CLOTH_TWILL
      vPleatGrain=pleatGrain;
    #endif
    #ifdef CLOTH_KNIT
      vKnitMagnitude=knitMagnitude;
    #endif
    #ifdef CLOTH_TEAR
      vTearSupport=tearSupport;
    #endif
    #ifdef CLOTH_LAYER_CONTACT
      vOcclusion=layerContact.x;
      vLayerContact=layerContact.y;
    #else
      vOcclusion=occlusion;
    #endif
    vAnkleRest=ankleRest; vWaleStrain=waleStrain; vFabricUV=uv;
    vFabricState=vec4(strain,damage,contact,lift);
    vFabricRegion=vec4(foot,footBlend,edgeDistance,toeClearance);`)
  shader.fragmentShader=varyings+declarations(fields,options)+shader.fragmentShader
    .replace('#include <lights_physical_pars_fragment>','#include <lights_physical_pars_fragment>\n'+functions)
    .replace('#include <normal_fragment_maps>','#include <normal_fragment_maps>\n'+surface)
    .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
      #ifdef CLOTH_TEXTILE
        // The anisotropic yarn lobe above supplies the fabric highlight.
        // Retain a soft base reflection on the yarn and full metallic trims.
        material.specularColor*=mix(.32,1.,metalnessFactor);
      #elif defined(CLOTH_COUTURE)
        material.specularColor*=.29;
      #endif
      if(g_kind==FAB_HOSIERY||g_kind==FAB_SILK)material.specularColor*=.73-.4*vFabricRegion.x;
    `)
    .replace('#include <opaque_fragment>',overlays+`
      float clothAccess=(1.-saturate(vOcclusion))*textileAccess;
      #ifdef CLOTH_LAYER_CONTACT
        clothAccess*=1.-saturate(vLayerContact);
      #endif
      #include <opaque_fragment>`)
}
