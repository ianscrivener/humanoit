import * as T from 'three'

// d'Eon et al., GPU Gems 3 ch. 14, six radial Gaussians. After projection
// onto a cylinder the marginal for each lobe is a 1D Gaussian with that σ.
// Store the signed change from Lambert. Linear interpolation keeps flat
// patches exact and lets each band have an independent spatial scale.
const profile=[
  [.080,.233,.455,.649],[.220,.100,.336,.344],[.432,.118,.198,0],
  [.753,.113,.007,.007],[1.411,.358,.004,0],[2.722,.078,0,0]
]
const width=129,height=65
let pixels
export function integrateProfile(){
  const data=new Uint16Array(width*height*4)
  for(let j=0;j<height;j++){
    const curvature=1.5*(j/(height-1))**2
    const samples=[]
    for(const [sigma,r,g,b] of profile){
      for(let i=-32;i<=32;i++){
        const t=i/8,angle=curvature*sigma*t
        if(Math.abs(angle)>Math.PI)continue
        samples.push([Math.cos(angle),Math.sin(angle),Math.exp(-.5*t*t),r,g,b])
      }
    }
    for(let i=0;i<width;i++){
      const cosine=i*2/(width-1)-1,sine=Math.sqrt(1-cosine*cosine)
      let r=0,g=0,b=0,rw=0,gw=0,bw=0
      for(const [x,y,w,a,c,d] of samples){
        const irradiance=w*(Math.max(0,x*cosine+y*sine)-Math.max(0,cosine))
        r+=irradiance*a;g+=irradiance*c;b+=irradiance*d
        rw+=w*a;gw+=w*c;bw+=w*d
      }
      const k=(j*width+i)*4
      data[k]=T.DataUtils.toHalfFloat(r/rw)
      data[k+1]=T.DataUtils.toHalfFloat(g/gw)
      data[k+2]=T.DataUtils.toHalfFloat(b/bw)
    }
  }
  return data
}
export function diffusionMap(){
  const texture=new T.DataTexture(pixels??=integrateProfile(),width,height,T.RGBAFormat,T.HalfFloatType)
  texture.magFilter=texture.minFilter=T.LinearFilter
  texture.name='Skin diffusion • cosine × curvature'
  texture.needsUpdate=true
  return texture
}

// Treat the analytical lobe as the unresolved part of the coat. At
// glancing angles a strand covers more of the projected skin. Bound the
// path at the silhouette and give the lobe back as the ribbons fade into
// the distant diffuse film, which has no strand reflection of its own.
export const fuzzGLSL=`
float unresolvedFuzz(float amount,float facing,float area,float fade){
  float path=area/max(.05,facing);
  float remaining=exp(-path/max(.001,amount));
  return amount*mix(remaining,1.,fade);
}
`

export const diffusionGLSL=`
${fuzzGLSL}
#ifdef FACIAL_FIBERS
uniform float fiberBlend;
#endif
uniform sampler2D skinDiffusion;
uniform vec2 skinRenderFlags;
uniform vec4 skinSpread,skinBack,skinLight;
float skinExposure,skinWeight,skinOilWeight,skinFilmWidth,skinCurvature,skinFuzzWeight,earRecess;
vec3 skinMacroNormal,skinEnergy;
vec3 diffuseProfile(float cosine,vec3 curvature){
  vec3 uv=(sqrt(clamp(curvature/1.5,0.,1.))*64.+.5)/65.;
  float x=(cosine*64.+64.5)/129.;
  return vec3(texture2D(skinDiffusion,vec2(x,uv.r)).r,
              texture2D(skinDiffusion,vec2(x,uv.g)).g,
              texture2D(skinDiffusion,vec2(x,uv.b)).b);
}
void RE_Direct_Dermal(const in IncidentLight light, const in vec3 pos, const in vec3 N,
 const in vec3 V, const in vec3 coatNormal, const in PhysicalMaterial mat,
 inout ReflectedLight sum) {
  if(skinWeight<=0.){
    RE_Direct_Physical(light,pos,N,V,coatNormal,mat,sum);
    return;
  }
  vec3 L=light.direction;
  float nl=saturate(dot(N,L)),t=clamp(dot(skinMacroNormal,L),-1.,1.);
  // Mix two complete GGX lobes with a common Fresnel response.
  PhysicalMaterial oilMat=mat;
  oilMat.roughness=min(mat.roughness,skinFilmWidth);
  vec3 base=BRDF_GGX_Multiscatter(L,V,N,mat);
  vec3 oil=BRDF_GGX(L,V,N,oilMat);
  vec3 sheen=mix(base,oil,skinWeight*skinOilWeight);
  // Leave the broad tissue response under a smoother mobile surface film.
  // Occlusion at the contact seam is applied after direct lighting.
  float film=lipCoating(vForm);
  if(film>0.){
    PhysicalMaterial coat=mat;
    coat.roughness=clamp(.45-.265*cosmetics.y,.205,.5);
    float glancing=pow(1.-saturate(dot(N,V)),5.);
    float fresnel=.032+.968*glancing;
    coat.specularColor=vec3(.032);
    float amount=film*cosmetics.y;
    sheen=mix(sheen*(1.-fresnel*amount),BRDF_GGX(L,V,N,coat),amount);
  }
  // A grazing light behind the ear cannot reach the floor of the bowl
  // through its outer wall. Preserve the reflection from frontal lamps
  // and the diffuse return transmitted through thin cartilage.
  if(earRecess>0.){
    float rim=(1.-smoothstep(-.48,.08,dot(L,V)))*(1.-smoothstep(.49,.81,t));
    sheen*=1.-.998*earRecess*rim;
  }
  sum.directSpecular+=nl*light.color*sheen;

  vec3 scatter=skinSpread.rgb*skinCurvature;
  // Only the diffused component follows the broad scan normal. Keep
  // transmission, fuzz, shadow visibility and GGX on their original inputs.
  #ifdef FACE_SCATTER_MAP
  float scatterCos=clamp(dot(skinMacroNormal+faceScatterDelta,L),-1.,1.);
  #else
  float scatterCos=t;
  #endif
  vec3 filtered=max(vec3(0.),vec3(max(scatterCos,0.))+diffuseProfile(scatterCos,scatter));
  vec3 blend=skinWeight*skinSpread.a*min(vec3(1.),skinSpread.rgb*vec3(1.4,.83,.62));
  vec3 delta=(filtered-nl)*blend*skinRenderFlags.x;
  // Projected rest-space chord, with an obliquity correction. Thick
  // regions fade fully before the 32 mm cap in the baked attribute.
  float back=max(0.,-t);
  float phase=mix(1.,pow(saturate(-dot(L,V)),4.),skinBack.z);
  // A thin MSAA triangle may cover a sample outside its pixel center.
  // Keep the exponential in its physical domain even at a degenerate rim.
  float thickness=clamp(vOptics.y,0.,32.);
  float depth=thickness/max(.0001,skinBack.y*(.62+.38*back));
  vec3 trans=exp(-depth*vec3(1.,2.45,3.65))*vec3(.86,.46,.32);
  trans*=skinWeight*skinBack.x*back*phase*(1.-smoothstep(19.,31.,thickness))*skinRenderFlags.y;
  vec3 lit=light.color*BRDF_Lambert(mat.diffuseColor);
  vec3 response=nl+delta+trans;
  // A direct light on the side of an opened fold should not retain
  // the deep red of a grazing ray. Only the dense component varies.
  if(handBloodDepth>0.)
    response*=exp(handBlood*handBloodDepth*(1.-smoothstep(.41,.95,t)));
  // The crest over the thumb joint loses more of a direct lamp than the
  // soft pad at its sides. Keep ambient light and surface glints intact.
  if(thumbDensity>0.)
    response*=exp2(-.71*thumbDensity*smoothstep(.2,.76,t));
  sum.directDiffuse+=lit*response;
  skinEnergy+=lit*(abs(delta)+trans);

  float fuzz=pow(1.-saturate(dot(skinMacroNormal,V)),3.)*(.14+.86*max(t,0.));
  sum.directSpecular+=light.color*fuzz*skinFuzzWeight*.19*skinWeight;
}
#undef RE_Direct
#define RE_Direct RE_Direct_Dermal
`

export const skinSetupGLSL=`
// Allow uncoated tissue to diffuse. The less translucent lip coating
// independently attenuates scattering and leaves a sharper reflection.
skinWeight=skinExposure*max(skinMask(),.74*lipBorder(vForm)*(1.-lipCoating(vForm))*(1.-vFeatures.y));
// A contact shadow blocks the external lamp, not transport inside the
// tissue. Use the same diffusion lookup at the posed lip roll, including
// the exposed rim of the seal. Derivatives measure local curvature in
// inverse millimetres and are evaluated outside divergent branches.
float outerLip=lipBorder(vForm)*vLipBand.z*skinRegion.w;
float kx=length(dFdx(skinMacroNormal))/max(1.e-5,1000.*length(dx));
float ky=length(dFdy(skinMacroNormal))/max(1.e-5,1000.*length(dy));
skinCurvature=mix(vOptics.x,max(vOptics.x,min(1.5,max(kx,ky))),outerLip);
skinWeight=max(skinWeight,skinExposure*outerLip);
skinEnergy=vec3(0.);
earRecess=0.;
float earX=abs(vForm.x);
if(skinPoreOffset.w>0.&&earX>.065){
  vec3 bowl=abs(vec3(earX,vForm.yz)-vec3(.076,1.575,.013));
  vec3 hollow=1.-smoothstep(vec3(.006,.010,.011),vec3(.011,.022,.022),bowl);
  earRecess=hollow.x*hollow.y*hollow.z*(1.-smoothstep(.92,.995,vShade.x));
}
skinFuzzWeight=skinLight.y;
#ifdef FACIAL_FIBERS
// Use rest coordinates so a hand brought up to the cheek keeps its own finish.
if(vFiberLight.z>0.&&vForm.y>1.46&&vForm.z>.018){
  float viewCos=isOrthographic?skinMacroNormal.z:dot(skinMacroNormal,facingView);
  skinFuzzWeight=unresolvedFuzz(skinLight.y,viewCos,vFiberLight.z,fiberBlend);
}
#endif
skinOilWeight=surface.oil;
skinFilmWidth=clamp(.49-.214*skinOil.y-.04*surface.sweat+2.8*surface.relief.variance,.245,.55);
`

export const skinOutputGLSL=`
if(skinLight.z>.5 && skinExposure>0.){
  int mode=int(skinLight.z);
  vec3 inspect=surface.pigment;
  if(mode==2)inspect=vec3(surface.skinRough);
  if(mode==3)inspect=vec3(skinOilWeight);
  if(mode==4)inspect=vec3(vOptics.x*2.);
  if(mode==5)inspect=vec3(vOptics.y/32.);
  if(mode==6)inspect=skinEnergy*4.;
  if(mode==7)inspect=totalSpecular;
  if(mode==8)inspect=normal*.5+.5;
  if(mode==9)inspect=vec3(.5)+surface.relief.slope*2.1;
  if(mode==10)inspect=vec3(surface.relief.fade);
  outgoingLight=mix(outgoingLight,inspect,skinExposure);
}
`

// Key shadow diffusion. Project a tangent disk in metres into the light's
// shadow map, including the change in receiver depth. Modify only the diffuse
// term. GGX highlights keep the direct light's geometric visibility.
export const shadowScatterGLSL=`
#if defined(USE_SHADOWMAP) && !defined(SHADOWMAP_TYPE_VSM) && (NUM_DIR_LIGHT_SHADOWS > 0 || NUM_SPOT_LIGHT_SHADOWS > 0)
  #if NUM_DIR_LIGHT_SHADOWS > 0
  #define STUDIO_SHADOW directionalShadowMap[0]
  vec4 lightSpace=vDirectionalShadowCoord[0];
  DirectionalLightShadow keyShadow=directionalLightShadows[0];
  vec3 keyEnergy=directionalLights[0].color;
  vec3 keyDirection=directionalLights[0].direction;
  #else
  #define STUDIO_SHADOW spotShadowMap[0]
  vec4 lightSpace=vSpotLightCoord[0];
  SpotLightShadow keyShadow=spotLightShadows[0];
  IncidentLight closeKey;
  getSpotLightInfo(spotLights[0],geometryPosition,closeKey);
  vec3 keyEnergy=closeKey.color;
  #ifdef STUDIO_KEY_FLAG
    keyEnergy*=studioKeyFlag(lightSpace.xy/max(.00001,lightSpace.w));
  #endif
  vec3 keyDirection=closeKey.direction;
  #endif
  vec3 shadowPos=lightSpace.xyz/max(.00001,lightSpace.w);
  vec3 du=dFdx(shadowPos),dv=dFdy(shadowPos);
  float keyCos=saturate(dot(skinMacroNormal,keyDirection));
  float strength=skinBack.w*skinWeight*skinSpread.a*keyCos*skinRenderFlags.x;
  if(receiveShadow && strength>0. && skinSpread.r>0. && lightSpace.w>0.){
    #ifdef CLOSE_KEY_DISK
    // Reuse the spot visibility already integrated for the direct light.
    float centerShadow=diskVisibility;
    #else
    float centerShadow=getShadow(STUDIO_SHADOW,keyShadow.shadowMapSize,keyShadow.shadowIntensity,
      keyShadow.shadowBias,keyShadow.shadowRadius,lightSpace);
    #endif
    // Orthonormalize the local axes before applying the world-space radius.
    float proj=dot(dx,dy)/max(dot(dx,dx),1.e-14);
    vec3 sx=du/max(length(dx),1.e-7);
    vec3 sy=(dv-proj*du)/max(length(dy-proj*dx),1.e-7);
    float visibility=0.;
    for(int tap=0;tap<8;tap++){
      float angle=float(tap)*2.399963;
      vec3 offset=(sx*cos(angle)+sy*sin(angle))*(.00062+float(tap)*.00034)*min(3.,skinSpread.r);
      vec3 coord=shadowPos+offset;
      visibility+=texture2DCompare(STUDIO_SHADOW,coord.xy,coord.z+keyShadow.shadowBias);
    }
    float broadShadow=mix(1.,visibility*.125,keyShadow.shadowIntensity);
    vec3 penumbra=(broadShadow-centerShadow)*min(skinSpread.rgb,vec3(1.))*vec3(.66,.18,.07);
    vec3 change=penumbra*strength*keyEnergy*BRDF_Lambert(material.diffuseColor);
    reflectedLight.directDiffuse=max(vec3(0.),reflectedLight.directDiffuse+change);
    skinEnergy+=abs(change);
  }
  #undef STUDIO_SHADOW
#endif
`
