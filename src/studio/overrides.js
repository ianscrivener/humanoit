import * as T from 'three'
import {faceChromaGLSL,faceChromaSlot,validateFaceChroma,validateFaceChromaPNG} from '../skin/face-chroma.js'
import {posedSlots,validatePoseCharts} from '../skin/posed-settings.js'
import {posedMaps,posedMapsGLSL} from './posed-maps.js'
import {buildLayers,createLayers,layerGLSL,layerSlots} from '../skin/texture-layers.js'

export const channels=['BaseColor','Normal','Roughness','Cavity','Occlusion','Specular']
export const tiles=['Face','Body']
const atlasSlots=[...layerSlots,faceChromaSlot,...posedSlots]
const primary=tiles.flatMap(t=>channels.map(c=>'map'+t+c))
export const textureSlots=[...primary,...layerSlots]
// All UV paint travels together. Only textureSlots share the override switch.
export const paintSlots=[...textureSlots,faceChromaSlot]
// Keep retired expression map attachments on round-trip, without loading them.
export const legacyTextureSlots=['CM1','CM2','CM3','WM1','WM2','WM3'].map(k=>'mapFace'+k)
const sizes={min:32,max:8192,maxArea:4096*4096*2}
export async function bitmap(bytes){
  const data=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes)
  const is=(i,...p)=>p.every((v,j)=>data[i+j]===v)
  if(!is(0,137,80,78,71,13,10,26,10)&&!is(0,255,216,255)&&!(is(0,82,73,70,70)&&is(8,87,69,66,80)))throw Error('Choose a PNG, JPEG or WebP texture.')
  if(data.length>40e6)throw Error('Choose a texture under 40 MB.')
  const image=await createImageBitmap(new Blob([data]),{colorSpaceConversion:'none',premultiplyAlpha:'none'})
  if(Math.min(image.width,image.height)<sizes.min||Math.max(image.width,image.height)>sizes.max||image.width*image.height>sizes.maxArea){
    image.close()
    throw Error('Use a texture from 32 px to 8K, up to 32 megapixels.')
  }
  return image
}
function texture(images,kind,maxTextureSize,forceSize){
  const source=images.flat().filter(Boolean)
  // With a given size an empty sheet is still filled with the neutral values.
  if(!source.length&&!forceSize)return
  const size=forceSize??Math.min(4096,maxTextureSize>>1,Math.max(...source.map(x=>Math.max(x.width,x.height))))
  const target=document.createElement('canvas')
  target.width=2*size;target.height=size
  const g=target.getContext('2d',{alpha:false})
  g.fillStyle=kind===0?'#ffffff':kind===1?'#8080ff':'#80ffff'
  g.fillRect(0,0,target.width,size)
  g.imageSmoothingQuality='high'
  for(let i=0;i<2;i++){
    if(!images[i].some(Boolean))continue
    if(kind<2)g.drawImage(images[i][0],i*size,0,size,size)
    else{
      const combined=g.getImageData(i*size,0,size,size)
      for(let j=0;j<3;j++)if(images[i][j]){
        g.drawImage(images[i][j],i*size,0,size,size)
        const data=g.getImageData(i*size,0,size,size).data
        for(let k=0;k<data.length;k+=4)combined.data[k+j]=data[k]
      }
      g.putImageData(combined,i*size,0)
    }
  }
  const map=new T.CanvasTexture(target)
  map.name=['Custom base color','Custom tangent normal','Custom roughness cavity occlusion'][kind]
  if(kind===0)map.colorSpace=T.SRGBColorSpace
  map.anisotropy=4
  return map
}
// Specular goes in the alpha of the mask layer, written straight into its bytes
// because a canvas would drop or premultiply it. Neutral gray around and under
// the images keeps mipmaps from drifting toward none or double.
function packSpecular(data,offset,images,size){
  for(let k=offset+3;k<data.length;k+=4)data[k]=128
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  const g=canvas.getContext('2d',{alpha:false})
  g.fillStyle='#808080'
  g.imageSmoothingQuality='high'
  for(const [tile,image] of images.entries()){
    if(!image)continue
    g.fillRect(0,0,size,size)
    g.drawImage(image,0,0,size,size)
    const pixels=g.getImageData(0,0,size,size).data
    for(let y=0;y<size;y++)for(let x=0;x<size;x++)
      data[offset+4*(2*size*y+tile*size+x)+3]=pixels[4*(size*y+x)]
  }
  canvas.width=canvas.height=1
}
function reliefMaps(groups,maxTextureSize){
  const layers=[groups.map(r=>r.slice(1,2)),groups.map(r=>r.slice(2,5))]
  const specular=groups.map(r=>r[5]),hasSpecular=specular.some(Boolean)
  const images=[...layers.flat(2),...specular].filter(Boolean)
  if(!images.length)return {}
  const size=Math.min(4096,maxTextureSize>>1,Math.max(...images.map(x=>Math.max(x.width,x.height))))
  const supported=layers.map(rows=>rows.flat().some(Boolean))
  supported[1]||=hasSpecular
  const depth=supported.filter(Boolean).length
  const data=new Uint8Array(8*size*size*depth)
  for(const [i,rows] of layers.entries()){
    if(!supported[i])continue
    const layer=texture(rows,i+1,maxTextureSize,size)
    const canvas=layer.image
    const offset=i&&supported[0]?8*size*size:0
    data.set(canvas.getContext('2d').getImageData(0,0,2*size,size).data,offset)
    if(i&&hasSpecular)packSpecular(data,offset,specular,size)
    canvas.width=canvas.height=1
    layer.dispose()
  }
  const map=new T.DataArrayTexture(data,2*size,size,depth)
  map.name='Custom tangent and surface detail'
  map.generateMipmaps=true;map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.anisotropy=4;map.needsUpdate=true
  return {map,maskIndex:depth-1}
}
export function createOverrides(nativeOnly){
  const names=['customAlbedo','customRelief']
  const uniforms=Object.fromEntries(names.map(k=>[k,{value:null}]))
  // Vector4 defaults w to 1. That would enable an empty cavity tile when
  // a delta or a garment map is the first texture applied to a new project.
  const flags=Array.from({length:2},()=>new T.Vector4(0,0,0,0))
  for(let i=0;i<2;i++)uniforms['custom'+tiles[i]]={value:new T.Vector4(0,0,0,0)}
  uniforms.customAO={value:new T.Vector2()}
  uniforms.customSpecular={value:new T.Vector2()}
  uniforms.customGreen={value:1}
  uniforms.customFaceDetail={value:0}
  uniforms.customFaceScatter={value:0}
  uniforms.customMaskIndex={value:0}
  uniforms.customFaceChroma={value:new T.Vector2(-1,0)}
  uniforms.faceChromaProbe={value:new T.Vector2()}
  const layers=createLayers(),posed=posedMaps()
  Object.assign(uniforms,layers.uniforms,posed.uniforms)
  let revision=0,pending=false
  let key='',primaryKey='',active=false,enabled=false,ao=[0,0],specular=[0,0]
  function clearMain(){
    for(const k of names){
      const item=uniforms[k].value
      if(item){item.dispose();if(item.isCanvasTexture)item.image.width=item.image.height=1}
      uniforms[k].value=null
    }
  }
  function dispose(){
    revision++
    pending=false
    clearMain();layers.dispose();posed.use()
    uniforms.customFaceChroma.value.set(-1,0)
    active=enabled=false;key=primaryKey=''
  }
  async function restore(attachments,getAsset,maxTextureSize=8192){
    const job=++revision
    pending=true
    const pack=ids=>ids.filter(id=>attachments[id]).map(id=>id+'='+attachments[id].id).join(',')
    const chroma=attachments[faceChromaSlot]
    const main=pack(primary),next=pack(atlasSlots)+(chroma?'/'+chroma.width:'')
    const slots=[...(main!==primaryKey?primary:[]),...(next!==key?atlasSlots:[])].filter(id=>attachments[id])
    const items={},maps=[]
    try{
      if(chroma){
        validateFaceChroma(chroma)
        if(nativeOnly!=null&&nativeOnly!==!!chroma.chart)
          throw Error('The face chroma map needs the matching Face 1001 UV chart.')
      }
      for(const id of slots){
        const bytes=await getAsset(attachments[id].id)
        if(job!==revision)return
        if(id===faceChromaSlot)validateFaceChromaPNG(bytes)
        items[id]=await bitmap(bytes)
        if(job!==revision)return
        if(id===faceChromaSlot){
          if(items[id].width!==attachments[id].width||items[id].height!==attachments[id].height)
            throw Error('The face chroma PNG does not match its saved dimensions.')
        }
        if(posedSlots.includes(id)){
          validatePoseCharts(items)
          const {width,height}=attachments[id]
          if(width!=null&&(width!==items[id].width||height!==items[id].height))
            throw Error('The expression map does not match its saved dimensions.')
        }
      }
      const groups=main!==primaryKey?tiles.map(tile=>channels.map(c=>items['map'+tile+c])):null
      let relief
      if(groups){
        maps.push(texture(groups.map(row=>row.slice(0,1)),0,maxTextureSize))
        relief=reliefMaps(groups,maxTextureSize)
        maps.push(relief.map)
      }
      if(next!==key){
        const atlas=buildLayers(items,maxTextureSize,attachments)
        layers.use(atlas)
        uniforms.customFaceChroma.value.set(atlas.indices?.[faceChromaSlot]??-1,0)
        posed.use(atlas.indices,atlas.grid)
      }
      if(groups){
        clearMain()
        uniforms.customMaskIndex.value=relief.maskIndex??0
        for(const [i,k] of names.entries())uniforms[k].value=maps[i]??null
        for(const [i,row] of groups.entries())flags[i].fromArray(row.map(x=>x?1:0))
        ao=groups.map(r=>r[4]?1:0)
        specular=groups.map(r=>r[5]?1:0)
      }
      active=!!(main||pack(layerSlots));key=next;primaryKey=main
    }catch(e){
      for(const map of maps)map?.dispose()
      if(job===revision)throw e
    }finally{
      if(job===revision)pending=false
      for(const image of Object.values(items))image.close()
    }
  }
  function update(look,footMap){
    enabled=active&&look.textureOverrides===true&&look.shade==='studio'
    const strength=tile=>enabled?T.MathUtils.clamp((look['map'+tile+'Strength']??100)/100,0,1):0
    for(const [i,tile] of tiles.entries()){
      const blend=strength(tile)
      uniforms['custom'+tile].value.copy(flags[i]).multiplyScalar(blend)
      uniforms.customAO.value.setComponent(i,blend*ao[i])
      uniforms.customSpecular.value.setComponent(i,blend*specular[i])
    }
    layers.update(strength('Body'),footMap)
    const chroma=uniforms.customFaceChroma.value
    chroma.y=chroma.x>=0&&look.shade==='studio'?T.MathUtils.clamp((look.mapFaceChromaStrength??100)*.01,0,1):0
    uniforms.customGreen.value=look.textureDirectX?-1:1
    uniforms.customFaceDetail.value=enabled?T.MathUtils.clamp((look.mapFaceDetail??0)/100,0,1):0
    uniforms.customFaceScatter.value=uniforms.customFace.value.y>0&&Number.isFinite(look.mapFaceScatter)
      ?T.MathUtils.clamp(look.mapFaceScatter*.01,0,1):0
  }
  return {restore,update,dispose,uniforms,posed,
    get pending(){return pending},
    get enabled(){return enabled||uniforms.footLayer.value>=0||uniforms.customFaceChroma.value.y>0}}
}

// Keep the extra texture lookup out of ordinary materials. Adjusting the
// strength of an already active map only changes its uniform.
export function faceScatterPass(material,amount){
  const active=amount>0
  if(active===!!material.defines.FACE_SCATTER_MAP)return
  if(active)material.defines.FACE_SCATTER_MAP=1
  else delete material.defines.FACE_SCATTER_MAP
  material.needsUpdate=true
}

export const overrideGLSL=`
varying vec2 vTileUV,vNativeUV;
uniform sampler2D customAlbedo;
uniform highp sampler2DArray customRelief;
uniform float customMaskIndex;
uniform vec4 customFace,customBody;
uniform vec2 customAO,customSpecular;
uniform float customGreen,customFaceDetail;
#ifdef FACE_SCATTER_MAP
uniform float customFaceScatter;
vec3 faceScatterDelta;
#endif
struct CustomChannels {
  vec4 bodySlope;
  float normalAmount;
  float detailOver;
  vec3 ts;
  float clothNormal;
  vec3 clothDirection;
  vec2 specular;
};
${layerGLSL}
${faceChromaGLSL}
${posedMapsGLSL}
CustomChannels applyMaps(inout vec3 color,inout float roughness,inout float cavity,inout float ao){
  float body=step(.5,vTileUV.x);
  vec4 flags=mix(customFace,customBody,body);
  float amount=mix(customAO.x,customAO.y,body);
  CustomChannels c;
  c.bodySlope=vec4(0.);
  c.ts=vec3(0.,0.,1.);
  c.clothNormal=0.;
  c.clothDirection=c.ts;
  c.normalAmount=flags.y;
  c.detailOver=customFaceDetail*(1.-body);
  // Value and weight. .5 leaves the reflectance unchanged.
  c.specular=vec2(.5,mix(customSpecular.x,customSpecular.y,body));
  if(flags.x>0.)color=mix(color,texture2D(customAlbedo,vTileUV).rgb,flags.x);
  if(flags.y>0.){
    vec3 ts=texture(customRelief,vec3(vTileUV.x,1.-vTileUV.y,0.)).xyz*2.-1.;
    ts.y*=customGreen;
    c.ts=normalize(vec3(ts.xy,max(.001,ts.z)));
  }
  if(flags.z+flags.w+amount+c.specular.y>0.){
    vec4 channels=texture(customRelief,vec3(vTileUV.x,1.-vTileUV.y,customMaskIndex));
    roughness=mix(roughness,channels.r,flags.z);
    cavity=mix(cavity,channels.g,flags.w);
    ao=mix(ao,channels.b,amount);
    c.specular.x=channels.a;
  }
  return c;
}
// A custom map holds the resting face. Layer pores and moving folds over it
// on request, measured from the smooth normal, instead of replacing them.
vec3 blendSurfaceNormal(vec3 procedural,vec3 mapped,vec3 garment,vec3 smoothNormal,CustomChannels c,float skin,float cloth){
  mapped=normalize(mapped+(procedural-smoothNormal)*c.detailOver);
  vec3 surface=mix(procedural,mapped,c.normalAmount*skin);
  return normalize(mix(surface,garment,c.clothNormal*cloth));
}
vec3 mapNormal(vec3 dx,vec3 dy,inout vec3 origin,vec3 procedural,CustomChannels c,float skin,float cloth){
#ifdef FACE_SCATTER_MAP
  faceScatterDelta=vec3(0.);
#endif
  vec2 u=dFdx(vTileUV),v=dFdy(vTileUV);
  float signD=sign(u.x*v.y-u.y*v.x);
  vec3 t=(dx*v.y-dy*u.y)*signD;
  vec3 b=(dy*u.x-dx*v.x)*signD;
  t-=origin*dot(t,origin);
  float mixAmount=c.normalAmount*skin+c.clothNormal*cloth;
  if((mixAmount<.00001&&dot(c.bodySlope,c.bodySlope)==0.)||dot(t,t)<1.e-23)return procedural;
  t=normalize(t);
  vec3 ortho=cross(origin,t)*sign(dot(b,cross(origin,t)));
  // The broad forms affect diffuse scattering too. Keep the small-scale
  // grain in the surface normal, below any custom normal map.
  vec3 broad=t*c.bodySlope.x+ortho*c.bodySlope.y;
  procedural=normalize(procedural+broad+t*c.bodySlope.z+ortho*c.bodySlope.w);
  vec3 detail=normalize(t*c.ts.x+ortho*c.ts.y+origin*c.ts.z);
  vec3 garment=normalize(mat3(t,ortho,origin)*c.clothDirection);
  vec3 smoothNormal=normalize(origin+broad);
  origin=normalize(origin+broad*(1.-mixAmount));
#ifdef FACE_SCATTER_MAP
  // A scan can contain broad folds as well as fine grain. Project a
  // 1.5 mm patch onto its local UV chart and sample the existing mip
  // chain once, before the lights. Keep at least a pixel of coverage.
  float amount=customFaceScatter*customFace.y*skin;
  if(amount>0. && vTileUV.x<.5){
    mat2 jac=mat2(dot(dx,t),dot(dx,ortho),dot(dy,t),dot(dy,ortho));
    float area=abs(determinant(jac));
    if(area>1.e-13){
      mat2 uvPatch=mat2(u,v)*inverse(jac)*max(.0015,sqrt(area));
      vec2 flip=vec2(1.,-1.);
      vec3 ts=textureGrad(customRelief,vec3(vTileUV.x,1.-vTileUV.y,0.),
        flip*uvPatch[0],flip*uvPatch[1]).xyz*2.-1.;
      vec3 filtered=normalize(t*ts.x+ortho*(ts.y*customGreen)+origin*max(.001,ts.z));
      faceScatterDelta=normalize(mix(origin,filtered,amount))-origin;
    }
  }
#endif
  return blendSurfaceNormal(procedural,detail,garment,smoothNormal,c,skin,cloth);
}`
