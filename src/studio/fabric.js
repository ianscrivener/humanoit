import {animeLightingGLSL,animeGuidePass,animeUniforms,updateAnimeUniforms} from './anime-lighting.js'
import {packFetch} from '../platform/pack-reader.js'
import {shinGLSL} from '../epic/shin.js'
import {calfGLSL} from '../extremities/calf-relief.js'
import {jewelryShadows} from '../clothing/jewelry-shadow.js'
import {receiveSoftbox} from './softbox.js'
import {fetchRuntime} from '../epic/package-reader.js'
import {ankleGain,updateDorsal} from '../extremities/dorsal-contours.js'
import {nailTransmission} from '../extremities/nail-contact.js'
import {footComplexion} from '../extremities/foot-complexion.js'
import {footSkinGLSL,updateFootFinish} from '../extremities/foot-skin.js'
import {handSkinGLSL} from '../extremities/hand-skin.js'
import {makeupMaterial,makeupGLSL} from '../portrait/makeup-material.js'
import {baseColor,baseLayerGLSL,studioTint} from './base-layer.js'
import {slotSurface,slotSurfaceGLSL} from './slot-surface.js'
import {keyDiskReceiver} from './key-disk.js'
import {inheritSource} from './material-slots.js'
import {faceChromaPass} from '../skin/face-chroma.js'
import {createOverrides,faceScatterPass,overrideGLSL} from './overrides.js'
import {currentQuality} from './quality.js'
import {lipField,lipTextures} from '../portrait/vermilion.js'
import * as T from 'three'
import {smooth} from '../math/mesh.js'
import {defaults,featureMasks,complexionUniforms,dermisGLSL} from '../portrait/complexion.js'
import {acquireMicro} from '../skin/micro.js'
import {proceduralDetail,acquireBodyDetail,bodyDetailGLSL,bodyTextureSlot} from '../skin/body-detail.js'
import {skinMotion} from '../skin/motion.js'
import {motionGLSL} from '../skin/motion-glsl.js'
import {skinDefaults} from '../skin/parameters.js'
import {librarySlot} from '../skin/library.js'
import {skinGLSL,skinMaterial,opticsAttribute} from '../skin/material.js'
import {diffusionGLSL,skinSetupGLSL,skinOutputGLSL,shadowScatterGLSL} from '../skin/diffusion.js'
export {appearanceControls} from '../portrait/complexion.js'

const clayNeutral=new T.Color(0xb8b8b9)

export const studioLook={
  ...defaults,...skinDefaults,skinLibrary:'procedural',
  skin:'#e4b7a6',top:'#292936',shorts:'#22232e',trim:'#b1adb8',hairColor:'#302328',
  clothing:false,hair:'none',showHair:true,stockings:0,stockTop:54,skirtLength:0,skirt:false,
  light:'nocturne',shade:'studio',details:74
}
export function garmentField(body,{animeNeck=false}={}) {
  // Studio one-piece edge and leg coordinate in the neutral pose.
  const field=new Float32Array(body.anchor.length/3*2)
  const mhr=body.engine==='momentum'
  // The portrait bridge has its own skin material. Let the neckline
  // rise farther out on the shoulder so it clears the entire join,
  // including the steps along the cut under the back of the neck.
  const rise=animeNeck ? .135 : .114
  for(let i=0,j=0;i<body.anchor.length;i+=3,j+=2){
    const x=Math.abs(body.anchor[i]), y=body.anchor[i+1],z=body.anchor[i+2],v=i/3
    const shoulder=mhr?body.regions.arms[v]:Math.min(1,body.regions.bicep[v]+body.regions.elbow[v]+body.regions.forearm[v]+body.regions.wrist[v]+body.regions.hand[v])
    const back=smooth(.065,-.04,z)
    const neck=1.386+.024*back+.076*smooth(0,rise,x)-y
    const arm=.186-.055*smooth(1.207,1.386,y)-x-.057*shoulder+.012*back
    const outer=.23-x-.05*shoulder
    const tank=Math.min(neck,arm+.025*smooth(1.23,1.17,y),outer)
    field[j]=mhr?Math.min(tank+.02,(body.regions.shirt[v]-.5)*.055+.18*smooth(1.1,1.03,y),outer+.14):tank
    field[j+1]=y+.042*(x-.106)
  }
  return field
}

// Shared between the live material and the UV baker. No translucent geometry
// or alpha sorting is needed. Fabric transmission is evaluated against skin.
export const fabricGLSL=dermisGLSL+skinGLSL+overrideGLSL+motionGLSL+bodyDetailGLSL+makeupGLSL+slotSurfaceGLSL+`
uniform vec3 skinColor,studioFabric;
uniform vec2 nailTransmission;
uniform bool meshTop,meshShorts,animePreview;
uniform float knitOpacity,knitHeight,detailLevel,clayMode;
varying vec2 vCut;
varying vec3 vForm;
varying vec3 vPigment;
varying vec4 vShade;
uniform bool nativeTiles;
${footSkinGLSL}
${handSkinGLSL}
#ifdef STUDIO_PREVIEW
uniform float studioOpacity;
uniform vec3 studioClayTint;
uniform float studioClayRoughness;
float studioCut(){
  float sides=mix(.235-abs(vForm.x),vCut.x,smoothstep(1.02,1.16,vForm.y));
  return min(sides,vCut.y-.735);
}
#endif
float aaPositive(float x) {
  float blur=max(.00012,fwidth(x)*.55);
  return smoothstep(-blur,blur,x);
}
float piping(float x,float size){
  float w=max(.00012,fwidth(x)*.53);
  return 1.-smoothstep(size-w,size+w,abs(x));
}
float grain(vec3 p) {
  p=fract(p*.1031);
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
void fabricGrain(vec3 p,out float fibres,out float speck){
  float weaveScale=max(fwidth(p.y),fwidth(p.x));
  float visibility=1.-smoothstep(.00024,.0015,weaveScale);
  float stitchA=sin(5100.*(p.y+.34*p.x+.52*p.z));
  float stitchB=sin(4800.*(p.y-.39*p.x-.36*p.z));
  fibres=(stitchA*stitchB)*visibility;
  speck=(grain(floor(p*1060.))-.5)*(.15+.85*visibility);
}
${baseLayerGLSL}
${shinGLSL}
${calfGLSL}
uniform float lipBounce,lipShelfShade;
struct SurfaceInfo {
 MakeupSample paint;
 vec3 motionColorDelta; vec2 motionSlope; float motionMask; float motionInspect;
 vec2 calf;
 vec3 albedo; vec3 baseColor; CustomChannels mapped; float cavity; float occlusion; float footRecess; vec2 fold; float stocking; float cloth; float seam; float micro; float skinRough; float pores; float oil; float sweat; vec3 pigment; MicroSample relief;
};
// The recessed mouth has two islands in the head tile. Work in
// neutral space so lip movement cannot drag a shadow over the face.
float cheekLining(vec3 p){
 if(momentum||vTileUV.x>=.5||(nativeTiles?vOptics.z<.5:(abs(vTileUV.x-.25)<.11||vTileUV.y<=.84)))return 0.;
 float deep=1.-smoothstep(.101,.113,p.z);
 float height=1.-smoothstep(.025,.039,abs(p.y-1.535));
 float width=1.-smoothstep(.039,.046,abs(p.x));
 return deep*height*width*(1.-customFace.x)*(1.-clayMode);
}
// Accessibility is a property of the opening in the neutral mesh. It is
// invariant under camera moves, light rig changes and head articulation.
float nasalAccess(float visibility){
 return smoothstep(.13,.91,visibility);
}
float nasalAperture(float access){
 return mix(.014,.77,access*access);
}
SurfaceInfo surfaceAt(float facing,float nasal) {
 vec3 p=vForm; float y=p.y; float x=abs(p.x);
 float shade=clamp(vShade.x,0.,1.);
 float cavity=clamp(vShade.y,0.,1.);
 // Baked neutral occlusion can duplicate shading from the posed upper lip.
 // Attenuate only the exterior, retaining contact at the seal and nostrils.
 vec3 upper=(vec3(x,y,p.z)-vec3(.004,1.548,.125))/vec3(.023,.011,.02);
 float bounce=lipBounce*exp(-dot(upper,upper))*(1.-vFeatures.y)*(1.-clayMode);
 shade=mix(shade,1.,bounce);
 cavity=mix(cavity,1.,bounce);
 SkinSample tissue=sampleSkin(p,skinColor*vPigment);
 SkinMotion motion=moveSkin(tissue,p);
 CustomChannels mapped=applyMaps(tissue.pigment,tissue.rough,cavity,shade);
 // The color map covered the moving folds. Put their change back on top.
 tissue.pigment=max(vec3(0.),tissue.pigment+motion.colorDelta*customFace.x*mapped.detailOver);
 // New chest layers fade along the base of the neck in neutral metres.
 // Migrated layers carry their original coverage on the new face tile.
 float collar=nativeTiles?1.-smoothstep(1.38,1.46,y):clamp(((1.-vTileUV.y)/.985-.9)*10.,0.,1.);
 if(collarLayer>=0.&&customBlend>0.)collar=texture(customLayers,vec3(vTileUV.x*2.,1.-vTileUV.y,collarLayer)).a;
 customDetail(tissue.pigment,cavity,mapped,collar);
 #if defined(FACE_CHROMA_MAP) || defined(FACE_CHROMA_PROBE)
   tissue.pigment=correctedFaceChroma(tissue.pigment);
 #endif
 MakeupSample paint=applyMakeup(tissue.pigment,tissue.rough,cavity);
 lipstickFinish(tissue,paint,p);
 paint.specular+=(mapped.specular.x-.5)*mapped.specular.y*(1.-paint.coverage);
 materialInstance(tissue,paint);
 float footRecess;
 footSkin(tissue,p,paint.specular,footRecess);
 vec2 calf=calfSkin(tissue,p);
 handSkin(tissue,p);
 if(shinDefinition>0.)tissue.relief.slope+=shinSlope(p);
 // The face map here carries no cheek pigment. Carry a warm tissue
 // colour into the separate albedo, with its own ambient visibility.
 float lining=cheekLining(p);
 tissue.pigment=mix(tissue.pigment,vec3(.103,.013,.012),lining);
 tissue.rough=mix(tissue.rough,.53,lining);
 shade=mix(shade,.056,lining);
 vec3 skin=tissue.pigment;
 float fibres=0.,speck=0.;
 float suit,seam,stocking=0.;
 vec3 fabric;
 #if defined(STUDIO_PREVIEW) && !defined(REVIEW_FITTING_SET)
   // Fade the material mask once, before color, relief and lighting diverge.
   suit=aaPositive(studioCut())*studioOpacity;
   seam=0.;
   fabric=studioFabric;
 #else
   fabricGrain(p,fibres,speck);
   fittingSet(p,suit,seam,fabric);
 #endif
 float waist=y-1.038-.013*smoothstep(0.,.16,x);
 if(meshTop)suit*=1.-aaPositive(waist);
 if(meshShorts)suit*=aaPositive(waist);
 if(meshTop&&meshShorts)suit=0.;
 seam*=suit;
 if(knitOpacity>=.002){
   fabricGrain(p,fibres,speck);
   float rim=pow(1.-facing,1.5);
   float cuff=knitHeight-vCut.y;
   stocking=aaPositive(cuff);
   float welt=aaPositive(cuff)*aaPositive(.025-cuff);
   float rib=piping(cuff-.002,.002)+piping(cuff-.021,.00095);
   float toe=1.-smoothstep(.015,.056,p.y);
   float density=clamp(knitOpacity*(.72+.43*rim+.46*welt+.22*toe+.26*rib)+.07*rim,0.,.93);
   vec3 sock=skin*vec3(.86,.88,.94)*pow(1.-density,1.48)+vec3(.016,.017,.023)*density;
   sock+=vec3(.052,.047,.057)*pow(facing,6.)*density;
   sock*=1.+detailLevel*(.17*fibres+.14*speck);
   skin=mix(skin,sock,stocking);
   seam+=(welt*.68+rib*.46)*stocking;
 }
 customFabric(fabric,mapped,suit,collar);
 if(generatedRelief)nativeBodyRelief(p,suit,stocking,tissue.relief.slope,cavity);
 #ifdef STUDIO_PREVIEW
   else bodyRelief(p,suit,stocking,mapped,cavity);
 #endif
 vec3 base=mix(skin,fabric*(1.+.04*fibres+.09*speck),suit);
 base=mix(base,mix(vec3(.48,.477,.485),vec3(.316,.32,.345),suit),clayMode);
 vec3 rawColor=base;
 vec3 ao=mix(vec3(.44,.335,.32),vec3(1.),pow(shade,1.22));
 // Live nasal shading uses visibility in the lighting pass, never twice.
 float separate=mix(skinRegion.w,1.,nasal)*(1.-suit)*(1.-stocking)*(1.-clayMode);
 base*=mix(ao,vec3(1.),separate);
 base*=.8+.2*cavity;
 base*=1.+(.5-skinRelief.w)*.92*(1.-cavity)*(1.-suit)*(1.-stocking)*(1.-clayMode);
 SurfaceInfo material;
 material.motionColorDelta=motion.colorDelta*(1.-customFace.x*(1.-mapped.detailOver));
 material.motionSlope=motion.slope*(1.-mapped.normalAmount*(1.-mapped.detailOver));
 material.motionMask=motion.mask;
 material.motionInspect=motion.inspect;
 material.paint=paint;
 material.albedo=base;
 material.baseColor=rawColor;
 material.mapped=mapped;
 material.occlusion=shade;
 material.footRecess=footRecess;
 material.calf=calf;
 material.cavity=cavity;
 material.skinRough=tissue.rough;
 material.pores=tissue.height;
 material.fold=tissue.fold;
 material.pigment=tissue.pigment;
 material.oil=tissue.oil;
 material.sweat=tissue.sweat;
 material.relief=tissue.relief;
 material.stocking=stocking;
 material.cloth=suit;
 material.seam=seam;
 material.micro=(speck*.21+fibres*.14)*detailLevel*(.08+.92*max(stocking,suit));
 return material;
}`

export async function createSurface(body,{studio=false}={}){
  const complexion=complexionUniforms(),skin=skinMaterial(complexion)
  const overrides=createOverrides(!!body.nativeOnly),makeup=makeupMaterial(),slots=slotSurface()
  const motion=skinMotion(overrides.posed)
  const uniforms={
    ...slots.uniforms,...motion.uniforms,lashShadow:{value:1},
    studioFabric:{value:new T.Color()},studioOpacity:{value:1},animePreview:{value:false},...animeUniforms(),
    animeHead:{value:false},animeViewToHead:{value:new T.Matrix4()},animeJawOpen:{value:0},
    studioClayTint:{value:new T.Color()},studioClayRoughness:{value:.63},
    ...overrides.uniforms,...makeup.uniforms,...complexion.uniforms,...skin.uniforms,skinRenderFlags:{value:new T.Vector2(1,1)},
    shinDefinition:{value:0},
    calfForce:{value:[new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)]},
    calfFit:{value:[new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)]},
    calfSurface:{value:[new T.Vector4(0,0,0,0),new T.Vector4(0,0,0,0)]},
    calfContours:{value:[new T.Vector3(),new T.Vector3()]},
    calfTravel:{value:[new T.Vector3(),new T.Vector3()]},
    ankleGain:{value:new T.Vector2()},
    dorsalLeft:{value:new T.Vector4(0,0,0,0)},dorsalRight:{value:new T.Vector4(0,0,0,0)},
    crestLeft:{value:new T.Vector4(0,0,0,0)},crestRight:{value:new T.Vector4(0,0,0,0)},
    skinColor:{value:new T.Color()},footFinish:{value:new T.Vector4(0,0,0,0)},toeMatte:{value:new T.Vector2()},
    studySkin:{value:new T.Vector2()},
    toeJoints:{value:Array.from({length:5},()=>new T.Vector2())},
    tailored:{value:false},seamTension:{value:1},baseTint:{value:new T.Color()},baseLayer:{value:true},momentum:{value:body.engine==='momentum'},
    meshTop:{value:false},meshShorts:{value:false},knitOpacity:{value:0},knitHeight:{value:.563},detailLevel:{value:1},clayMode:{value:0}
  }
  const material=new T.MeshStandardMaterial({color:0xffffff,roughness:.54})
  // Digit cards also use the studio suit, but only a full viewport
  // supplies the anime guide attribute and its lighting functions.
  if(studio)material.defines.ANIME_GUIDE=1
  const library=librarySlot(message=>{
    material.userData.skinLibraryStatus=message
    material.dispatchEvent({type:'bodytexture'})
  })
  Object.assign(uniforms,library.uniforms)
  material.addEventListener('dispose',library.dispose)
  material.addEventListener('dispose',complexion.dispose)
  material.addEventListener('dispose',skin.dispose)
  material.addEventListener('dispose',overrides.dispose)
  material.addEventListener('dispose',makeup.dispose)
  const n=body.anchor.length/3
  const pigment=new T.BufferAttribute(new Float32Array(n*3).fill(1),3)
  // Keep baked visibility and cavity in xy. The web and nail shadows
  // have different lifetimes, so each owns a separate component.
  const ao=new Float32Array(n*4)
  for(let i=0;i<n;i++)ao[4*i]=ao[4*i+1]=1
  const [optics,res]=await Promise.all([opticsAttribute(body.engine,n),
    body.engine==='epic'?fetchRuntime('studio/epic.ao'):packFetch((import.meta.env?.BASE_URL||'./')+'studio/'+body.engine+'.ao')])
  if(res.ok){
    const bytes=new Uint8Array(await res.arrayBuffer())
    if(bytes.length===n*2)for(let i=0;i<n;i++){
      ao[4*i]=bytes[2*i]/255
      ao[4*i+1]=bytes[2*i+1]/255
    }
  }
  const [micro,installedDetail]=await Promise.all([acquireMicro(),
    studio&&body.engine==='epic'?acquireBodyDetail():null])
  const detail=installedDetail??(studio&&body.blocks?proceduralDetail():null)
  uniforms.nativeTiles={value:!!body.nativeOnly}
  uniforms.generatedRelief={value:!!detail?.procedural}
  uniforms.bodyDetailMap={value:detail?.texture??null}
  uniforms.bodyDefinition={value:0}
  const bodyMaps=detail&&bodyTextureSlot(detail,uniforms.bodyDetailMap,message=>{
    material.userData.bodyTextureStatus=message
    material.dispatchEvent({type:'bodytexture'})
  })
  if(bodyMaps)material.addEventListener('dispose',bodyMaps.dispose)
  const lips=lipTextures()
  uniforms.lipSurface=lips.uniform
  material.addEventListener('dispose',lips.dispose)
  uniforms.skinMicro={value:micro.texture}
  material.addEventListener('dispose',micro.release)
  // Shared attributes are also expanded at UV seams and in the export baker.
  const attributes={
    footRelief:new T.BufferAttribute(new Float32Array(n*4),4),
    footField:new T.BufferAttribute(new Float32Array(n*4),4),
    footVein:new T.BufferAttribute(new Float32Array(n*4),4),
    footStyle:new T.BufferAttribute(new Float32Array(n*4),4),
    optics,lipBand:lipField(body),features:new T.BufferAttribute(featureMasks(body),4),
    form:new T.BufferAttribute(body.anchor,3),cut:new T.BufferAttribute(garmentField(body),2),
    pigment,shade:new T.BufferAttribute(ao,4)
  }
  if(body.lining){
    const extended=new T.BufferAttribute(new Float32Array(n*3),3)
    for(let i=0;i<n;i++)extended.setXY(i,optics.getX(i),optics.getY(i))
    attributes.optics=extended
  }
  if(studio)attributes.animeGuide=new T.BufferAttribute(new Float32Array(n*4),4).setUsage(T.DynamicDrawUsage)
  const sourceCut=attributes.cut.array
  let portraitCut
  let guidePass,guideSource,guideVersion,guidePosition,positionVersion
  function animeNormals(normal,position){
    const guide=attributes.animeGuide
    if(!guide||!body.topology||!uniforms.animePreview.value)return
    if(guideSource===normal.array&&guideVersion===normal.version&&
      guidePosition===position?.array&&positionVersion===position?.version)return
    guidePass??=animeGuidePass(body)
    guidePass(position?.array,normal.array,guide.array)
    guidePosition=position?.array
    positionVersion=position?.version
    guide.needsUpdate=true
    guideSource=normal.array
    guideVersion=normal.version
  }
  uniforms.nailTransmission={value:nailTransmission(attributes.shade)}
  const attrs=`
    attribute vec3 form,pigment,lipBand;
    varying vec2 vTileUV,vNativeUV;
    varying vec3 vLipBand;
    attribute vec3 optics;
    attribute vec4 shade;
    attribute vec4 footRelief;
    varying vec4 vFootRelief;
    centroid varying vec3 vOptics;
    attribute vec2 cut;
    attribute vec4 features,footField,footVein,footStyle;
    varying vec4 vFootField,vFootVein,vFootStyle;
    varying vec4 vFeatures;
    varying vec2 vCut;
    varying vec3 vForm,vPigment;
    varying vec4 vShade;`
  // Source materials and their tangent derivatives always use their authored
  // coordinates. UV baking already supplies these in the export UV channel.
  const useTiles=studio&&!!body.tileUV
  if(useTiles){
    material.defines.HUMANOIT_TILES=1
    material.defaultAttributeValues={...material.defaultAttributeValues,tileUV:[0,0]}
  }
  const assign='vNativeUV=uv; vTileUV=uv; vLipBand=lipBand; vOptics=optics; vFeatures=features; vCut=cut; vForm=form; vPigment=pigment; vShade=shade; vFootRelief=footRelief; vFootField=footField; vFootVein=footVein; vFootStyle=footStyle;'
  const shadows=jewelryShadows(material)
  const keyDisk=keyDiskReceiver(material)
  material.onBeforeCompile=shader=>{
    receiveSoftbox(shader)
    Object.assign(shader.uniforms,uniforms)
    const varying=studio?'varying vec4 vAnimeGuide;\n':''
    const guide=studio?'vAnimeGuide=vec4(normalMatrix*(normal+animeGuide.xyz),animeGuide.w);':''
    const tileAttribute=useTiles?'attribute vec2 tileUV;\n':''
    const previewAssign=useTiles?assign.replace('vTileUV=uv;', 'vTileUV=tileUV;'):assign
    shader.vertexShader=tileAttribute+(studio?'attribute vec4 animeGuide;\n':'')+varying+attrs+'\n'+shader.vertexShader
      .replace('#include <begin_vertex>','#include <begin_vertex>\n'+previewAssign+guide)
    shader.fragmentShader=varying+(studio?animeLightingGLSL:'')+fabricGLSL+'\n'+shader.fragmentShader
      .replace('#include <lights_physical_pars_fragment>','#include <lights_physical_pars_fragment>\n'+diffusionGLSL)
      .replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
      vec3 dx=dFdx(-vViewPosition),dy=dFdy(-vViewPosition);
      // At a folded lip corner the area-weighted shared vertex normal
      // can point behind a tiny triangle. Keep its tangent direction,
      // limiting only the component along the actual deformed facet.
      vec3 fold=vec3(abs(vForm.x),vForm.yz)-vec3(.024,1.535,.110);
      bool atSeal=!momentum && dot(fold,fold)<.000144;
      vec3 facet=vec3(0.);
      if(atSeal){
        vec3 area=cross(dx,dy);
        facet=area*inversesqrt(max(1.e-24,dot(area,area)));
        float projection=dot(normal,facet);
        if(projection<.24)normal=normalize(normal+(.24-projection)*facet);
      }
      vec3 facingView=normalize(vViewPosition);
      float facing=saturate(dot(facingView,normal));
      // Respect authored base colors that replace the procedural complexion.
      bool proceduralFace=!momentum;
      float nasal=proceduralFace ? nasalRegion(vForm,vShade.x)*(1.-customFace.x) : 0.;
      SurfaceInfo surface=surfaceAt(facing,nasal);
      diffuseColor.rgb=surface.albedo;
      skinMacroNormal=normal;
      skinExposure=(1.-surface.cloth)*(1.-surface.stocking)*(1.-clayMode);
      ${skinSetupGLSL}
      // A highly visible lower rim still diffuses light even where the
      // inner-wall mask saturates. Use the existing skin profile and thickness.
      nasal*=skinExposure;
      float access=nasalAccess(surface.occlusion);
      float rim=nasal*access;
      skinWeight=max(skinWeight,.35*rim);
      metalnessFactor=surface.paint.metal*skinExposure;
      skinOilWeight*=surface.paint.fuzz;
      float lipMoisture=surface.fold.y*skinExposure*lipFilm.x;
      skinFilmWidth=mix(skinFilmWidth,min(.19,skinFilmWidth),lipMoisture);
      roughnessFactor=mix(surface.skinRough,.77,surface.cloth)-surface.stocking*.117+surface.micro*.16;
      #ifdef STUDIO_PREVIEW
        diffuseColor.rgb*=mix(vec3(1.),studioClayTint,clayMode);
        roughnessFactor=mix(roughnessFactor,studioClayRoughness,clayMode);
      #else
        roughnessFactor=mix(roughnessFactor,.63,clayMode);
      #endif
      // A derivative height gradient resolves the fine binding of the fabric
      // without depending on UV scale or tangent discontinuities.
      vec3 bx=cross(dy,normal),by=cross(normal,dx);
      float det=dot(dx,bx);
      float bump=.00042*surface.seam+.000065*surface.micro+.000105*skinExposure*surface.pores;
      bump+=skinExposure*surface.calf.x;
      vec3 slope=skinExposure*surface.relief.slope;
      vec2 grad=vec2(dot(slope,dFdx(vForm)),dot(slope,dFdy(vForm)));
      float strain=lipSlopeGain(vForm,dx,dy);
      vec3 stepN=sign(det)*((dFdx(bump)*strain+grad.x)*bx+(dFdy(bump)*strain+grad.y)*by);
      normal=normalize(max(1.e-10,abs(det))*normal-stepN);
      vec3 broadNormal=normal;
      normal=mapNormal(dx,dy,skinMacroNormal,normal,surface.mapped,skinExposure,surface.cloth*(1.-clayMode));
      // A stretched, polished joint retains the broader hood and tendon
      // shape while reducing the imprint of fine registered skin lines.
      float jointGloss=vForm.y>.45?skinExposure*smoothstep(.04,.94,vFootField.w):0.;
      if(jointGloss>0.){
        normal=normalize(mix(normal,broadNormal,.52*jointGloss));
        skinFilmWidth=mix(skinFilmWidth,min(.30,skinFilmWidth),jointGloss);
      }
      // Resolve the broader ridges in diffuse lighting as well as in the
      // oil highlight. Keep this local to exposed skin.
      float dorsal=skinExposure*smoothstep(.02,.6,max(vFootRelief.x,vFootVein.w*vFootStyle.z));
      dorsal=max(dorsal,skinExposure*surface.calf.y);
      if(shinDefinition>0.)dorsal=max(dorsal,1.27*skinExposure*shinMask(vForm)*smoothstep(0.,.6,shinDefinition));
      if(dorsal>0.){
        float response=.62-.09*smoothstep(.02,.6,-vFootVein.w);
        skinMacroNormal=normalize(mix(skinMacroNormal,normal,response*dorsal));
      }
      if(atSeal && dot(normal,facet)<.12)
        normal=normalize(normal+(.12-dot(normal,facet))*facet);
      `)
      .replace('#include <lights_physical_fragment>',`#include <lights_physical_fragment>
      material.specularColor=mix(material.specularColor,vec3(skinLight.w*surface.paint.specular*2.),skinWeight*(1.-metalnessFactor));`)
      .replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
      ${shadowScatterGLSL}
      // Separate AO normally affects only ambient irradiance.
      if(handBloodDepth>0.)reflectedLight.indirectDiffuse*=exp(.8*handBlood*handBloodDepth);
      float ambient=mix(1.,surface.occlusion,skinRegion.w*skinExposure);
      // The studio fill and edge lights have no shadow maps. Limit their
      // reach inside the opening and keep bounced light warm at the rim.
      vec3 bounce=mix(vec3(.21,.13,.105),vec3(.86,.70,.66),access);
      reflectedLight.indirectDiffuse*=mix(vec3(ambient),surface.occlusion*bounce,nasal);
      reflectedLight.directDiffuse*=mix(1.,nasalAperture(access),nasal);
      reflectedLight.indirectSpecular*=mix(ambient,access,nasal);
      // The short lateral hollow partly shields grazing studio lights.
      // Keep a soft diffuse return from the surrounding tissue.
      float blocked=surface.footRecess*skinExposure;
      reflectedLight.indirectDiffuse*=1.-blocked;
      reflectedLight.indirectSpecular*=1.-blocked;
      reflectedLight.directDiffuse*=1.-blocked*vec3(.66,.82,.84);
      reflectedLight.directSpecular*=1.-.82*blocked;
      // Nearby toe walls block the sky and reflections. Keep some direct
      // light in the narrowest gaps to approximate soft tissue transport.
      if(skinExposure>0. && vShade.z+vShade.w>0.){
        // A smoothed normal on the underside of the web can face away
        // from the eye even on a visible triangle. Fade its direct lobe at
        // grazing angles and preserve light scattered into the recess.
        float underside=1.-smoothstep(.008,.016,vForm.y);
        float grazing=1.-smoothstep(-.09,.09,dot(skinMacroNormal,facingView));
        float visibleWeb=1.-skinExposure*grazing*underside*smoothstep(0.,.025,vShade.z);
        reflectedLight.directDiffuse*=visibleWeb;
        reflectedLight.directSpecular*=visibleWeb;
        // Two facing walls reduce the open fraction of the hemisphere
        // on both sides. Keep slightly more long-wavelength return.
        float openSky=1.-clamp(vShade.z,0.,1.);
        float enclosed=(1.-openSky*openSky)*skinExposure;
        // A little red-weighted return between adjacent pads. Only
        // relax the diffuse occlusion, leaving reflections blocked.
        float tissueCover=(vForm.x>0.?studySkin.x:studySkin.y)*skinMask()
          *(1.-smoothstep(.055,.10,vForm.y));
        float softWeb=enclosed*(1.-.39*tissueCover);
        float fold=clamp(vShade.w,0.,1.)*skinExposure;
        fold*=1.-.22*tissueCover;
        // The thin skin in a nail groove returns more red light. The
        // transfer remains absorptive in all three channels.
        float transfer=vForm.x>0.?nailTransmission.x:nailTransmission.y;
        vec3 absorption=vec3(1.30,1.36,1.37)-transfer*vec3(.72,-.072,-.23);
        vec3 bounceLight=exp(-vec3(.47,.73,.78)*softWeb-absorption*fold);
        reflectedLight.indirectDiffuse*=bounceLight*(1.-.86*softWeb);
        reflectedLight.directDiffuse*=bounceLight*(1.-.57*softWeb);
        reflectedLight.indirectSpecular*=(1.-.96*enclosed)*exp(-1.68*fold);
        reflectedLight.directSpecular*=(1.-.88*enclosed)*exp(-2.04*fold);
      }
      // Translucent tissue scatters light into the outer contact crease.
      // Confine the lift to the exposed rim, retaining the occluded cavity.
      if(lipResponse.x>0. && vLipBand.z>0.){
        float seam=1.-smoothstep(.0,.77,abs(vLipBand.y));
        float spread=seam*lipResponse.x*skinExposure*lipBorder(vForm)*vLipBand.z;
        reflectedLight.indirectDiffuse+=spread*surface.albedo*vec3(.88,.62,.56);
      }
      // Only mapped folds carry a signed height and a measured wetness
      // response. They travel with the lip even when the highlight moves.
      float groove=clamp(surface.fold.x*1.10,-.38,.12)*skinExposure;
      reflectedLight.indirectDiffuse*=1.+groove;
      reflectedLight.directDiffuse*=1.+groove;
      float wet=surface.fold.y*skinExposure;
      // The film thins towards the rim and corners. Keep glints
      // on the rolled wet surface instead of the skin over the bow.
      float rimFilm=max(smoothstep(.015,.023,abs(vForm.x)),smoothstep(.4,.93,vLipBand.y));
      float dryEdge=rimFilm*lipBorder(vForm)*vLipBand.z*skinExposure*lipResponse.x;
      // Keep the film dependent on reflected light. A diffuse white veil
      // would desaturate the whole wet line, especially on dark skin.
      reflectedLight.directSpecular*=(1.+wet*.9+.62*lipMoisture)*(1.-.92*dryEdge);
      if(lipFilm.x<.5)
        reflectedLight.indirectSpecular+=wet*.29*vec3((reflectedLight.directDiffuse.r+reflectedLight.indirectDiffuse.r)/max(.1,surface.albedo.r));
      reflectedLight.indirectSpecular*=(1.+wet*.48+.46*lipMoisture)*(1.-.85*dryEdge);
      // Fine creases occlude some fill light even outside specular highlights.
      float crease=lipControls.y*clamp(-surface.pores*.56,0.,.52)*skinExposure*outerLip;
      reflectedLight.indirectDiffuse*=1.-crease;
      reflectedLight.directDiffuse*=1.-.46*crease;
      // Approximate short-range occlusion below a projecting lower rim.
      // Its distance follows the anatomical rim through pose changes.
      // Keep it out of the pigment texture and fade on upward facing skin.
      if(lipShelfShade>0. && vLipBand.y<-.85 && vLipBand.z>0.){
        float d=(vLipBand.x+.92)/1.31;
        float zone=exp(-d*d)*(1.-smoothstep(.006,.018,abs(vForm.x)));
        float fold=lipShelfShade*zone*skinExposure*vLipBand.z*(1.-smoothstep(.0,.62,inverseTransformDirection(skinMacroNormal,viewMatrix).y));
        reflectedLight.indirectDiffuse*=1.-.93*fold;
        reflectedLight.indirectSpecular*=1.-.90*fold;
        reflectedLight.directDiffuse*=1.-.67*fold;
      }
      // Occlude reflections behind the lip seal and in the nostrils. A
      // front-facing lip keeps its own glossy highlight and pore response.
      float polish=.67+.21*lipBorder(vForm)+.25*vFeatures.w;
      float inner=vFeatures.y*(1.-.35*rim);
      float reflection=mix(1.,mix(polish,skinLight.x*1.56,skinMask())*(1.-.992*inner),skinExposure);
      reflectedLight.directSpecular*=reflection*mix(1.,access,nasal);
      reflectedLight.indirectSpecular*=reflection;
      // Studio key and environment light reach this surface only through
      // the aperture. A little scattered light remains even at the back.
      float cheek=cheekLining(vForm);
      reflectedLight.directSpecular*=1.-.986*cheek;
      reflectedLight.indirectSpecular*=1.-.98*cheek;
      reflectedLight.directDiffuse*=1.-.922*cheek;
      reflectedLight.indirectDiffuse*=1.-.64*cheek;
      reflectedLight.indirectDiffuse+=vec3(.0032,.00049,.00047)*cheek;`)
      .replace('#include <opaque_fragment>',`
      float grazing=pow(1.-facing,3.);
      outgoingLight+=grazing*(surface.cloth*.035+surface.stocking*.043)*vec3(.9,.93,1.);
      #if defined(STUDIO_PREVIEW) && defined(ANIME_GUIDE)
        if(animePreview){
          vec3 eye=isOrthographic?vec3(0.,0.,1.):facingView;
          float cloth=max(surface.cloth,surface.stocking);
          vec3 base=mix(skinColor,surface.baseColor,mix(.045,1.,cloth));
          // Follow the neutral fabric coordinates as legs bend. Fade the
          // fill out at the waist and keep the rear fold legible.
          float fill=surface.cloth*(1.-smoothstep(.80,1.055,vCut.y))*mix(.7,1.,smoothstep(-.07,.04,vForm.z));
          float dorsum=smoothstep(-.013,.055,-vForm.z)*(1.-smoothstep(.124,.224,abs(vForm.x)))*
            smoothstep(.83,1.035,vForm.y)*(1.-smoothstep(1.39,1.465,vForm.y));
          float collar=(1.-cloth)*smoothstep(1.392,1.45,vForm.y)*(1.-smoothstep(1.477,1.50,vForm.y))*
            (1.-smoothstep(.074,.133,abs(vForm.x)));
          outgoingLight=animeShade(normalize(vNormal),eye,base,cloth,surface.occlusion,vViewPosition,
            normalize(vAnimeGuide.xyz),fill,dorsum,animeBackRelief(vForm,vAnimeGuide.w,dorsum),collar);
          #ifndef REVIEW_FITTING_SET
          // A restrained inline follows the border between the two
          // materials. Its width is in pixels and follows the cut in pose.
          float cut=studioCut();
          float width=max(.0001,fwidth(cut));
          float hem=studioOpacity*(1.-smoothstep(.08,.94,abs(cut)/width));
          if(!(meshTop||meshShorts))outgoingLight*=1.-vec3(.62,.90,.86)*animeDetailInk*hem;
          #endif
        }
      #endif
      ${skinOutputGLSL}
      if(skinMotionView>0&&(skinMotionGain.w>0.||inspectPlacement())&&skinExposure>0.){
        vec3 cold=vec3(.032,.042,.065)+.21*vec3(dot(outgoingLight,vec3(.21,.72,.07)));
        vec3 hot=mix(vec3(.03,.58,.95),vec3(1.,.33,.035),smoothstep(.15,.85,surface.motionInspect));
        outgoingLight=mix(cold,hot,smoothstep(0.,.87,surface.motionInspect));
      }
      #include <opaque_fragment>`)
    shadows.compile(shader)
    keyDisk.compile(shader)
  }
  function refreshBaseTint(){
    uniforms.baseTint.value.set(baseColor??uniforms.skinColor.value)
    uniforms.studioFabric.value.set(studioTint.color)
    uniforms.studioOpacity.value=studioTint.opacity/100
  }
  function quality(q){
    const flags=currentQuality(q)?.flags
    uniforms.skinRenderFlags.value.set(flags?.bSubsurfaceScattering===false?0:1,flags?.bTransmissionForAllLights===false?0:1)
  }
  function updatePolish(look){
    complexion.update(look)
  }
  function updateClayShading(look){
    // Apply the same change as the plain sculpt material while preserving
    // the layered preview's original cloth contrast and roughness.
    const settings=look.shade==='clay'?(look.clayShading??look.pipelineSettings?.clay):null
    const tint=uniforms.studioClayTint.value.set(settings?.tint??clayNeutral)
    tint.r/=clayNeutral.r;tint.g/=clayNeutral.g;tint.b/=clayNeutral.b
    uniforms.studioClayRoughness.value=.63*((settings?.roughness??72)/72)
  }
  function update(look,tint,animeNeck=false,head,controls=body.head?.rawControls) {
    const cut=studio&&animeNeck?(portraitCut??=garmentField(body,{animeNeck:true})):sourceCut
    if(attributes.cut.array!==cut){
      attributes.cut.array=cut
      attributes.cut.needsUpdate=true
    }
    quality(look.quality)
    slots.update(look)
    overrides.update(look,body.engine==='epic'?footComplexion(look.footDetail):undefined)
    faceScatterPass(material,uniforms.customFaceScatter.value)
    faceChromaPass(material,uniforms.customFaceChroma.value.y)
    if(head!==undefined)motion.frame(head?.raw,controls,look)
    else motion.update(look)
    makeup.update(look)
    lips.update(look.lipMap,look.faceFidelity===true)
    complexion.update(look)
    const skinValues=skin.update(look)
    library.update(inheritSource(look)?look.skinLibrary:'procedural',skinValues)
    bodyMaps?.select(skinValues.skinBodyTexture)
    uniforms.bodyDefinition.value=detail&&look.shade==='studio'&&inheritSource(look)?skinValues.skinBodyDefinition*.01:0
    const base=look.clothing===false
    uniforms.baseLayer.value=base
    uniforms.tailored.value=body.engine==='epic'&&!!look.tailored
    uniforms.seamTension.value=(look.seamTension??70)/70
    const feet=look.footDetail
    uniforms.ankleGain.value.set(ankleGain(feet?.left),ankleGain(feet?.right))
    updateFootFinish(uniforms.footFinish.value,feet,uniforms.toeMatte.value,uniforms.toeJoints.value,uniforms.studySkin.value)
    updateDorsal(uniforms.dorsalLeft.value,uniforms.crestLeft.value,feet?.left)
    updateDorsal(uniforms.dorsalRight.value,uniforms.crestRight.value,feet?.right)
    uniforms.skinColor.value.set(look.skin)
    refreshBaseTint()
    uniforms.knitOpacity.value=base?0:look.stockings*.01
    uniforms.knitHeight.value=.497+.00128*look.stockTop
    uniforms.meshTop.value=!base&&!!look.meshTop
    uniforms.meshShorts.value=!base&&!!look.meshShorts
    uniforms.animePreview.value=look.renderStyle==='anime'&&look.shade==='studio'
    if(uniforms.animePreview.value)updateAnimeUniforms(uniforms,look)
    uniforms.clayMode.value=look.shade==='studio'?0:1
    if(studio)updateClayShading(look)
    uniforms.detailLevel.value=look.details*.01
    if(tint){pigment.array.set(tint);pigment.needsUpdate=true}
  }
  return {attributes,uniforms,material,motion,shadows,keyDisk,update,animeNormals,updatePolish,updateClayShading,quality,refreshBaseTint,attrs,assign,overrides,makeup,library}
}
