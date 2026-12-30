// Share one array sampler between chest, garment, foot, chroma and expression maps.
import {posedSlots} from './posed-settings.js'
import {faceChromaSlot,packFaceChroma} from './face-chroma.js'
import * as T from 'three'
export const chestKeys=['BaseColor','Normal','Cavity']
export const fabricKeys=['BaseColor','Normal','Mask']
export const layerSlots=[
  ...chestKeys.map(k=>'mapChest'+k),
  ...fabricKeys.map(k=>'mapBodyUnderwear'+k),
  ...fabricKeys.slice(0,2).map(k=>'mapChestUnderwear'+k)
]
// Keep RGBA coverage for alpha-aware mip filtering. Transparent pixels
// must contribute zero RGB weight, not darken the material under coverage.
export function premultiplyLayerRGBA(channel){
  for(let p=0;p<channel.length;p+=4){
    const a=channel[p+3]/255
    channel[p]=Math.round(channel[p]*a)
    channel[p+1]=Math.round(channel[p+1]*a)
    channel[p+2]=Math.round(channel[p+2]*a)
  }
  return channel
}
function readChroma(image){
  // Canvas alpha blending would corrupt the signed remainder in A.
  // Read opaque source codes first and pack before any resampling.
  const canvas=document.createElement('canvas'),side=image.width
  canvas.width=canvas.height=side
  const ctx=canvas.getContext('2d')
  ctx.drawImage(image,0,0)
  const {data}=ctx.getImageData(0,0,side,side)
  canvas.width=canvas.height=1
  return packFaceChroma(data)
}
export function buildLayers(items,maxSize,attachments={}){
  const layers=layerSlots.filter(id=>items[id])
  const regional=layers.length>0
  const image=items[faceChromaSlot],chroma=image&&readChroma(image)
  if(chroma)layers.push(faceChromaSlot)
  const charts=posedSlots.filter(id=>items[id])
  if(!layers.length&&!charts.length)return {}
  const chartSize=Math.max(0,...charts.map(k=>items[k].width))
  // Leave room for the fitted 2K field even when the only uploaded
  // image is a small brush mask. Enabling that field is a live toggle.
  const regionalSize=regional?Math.max(...layers.map(k=>Math.max(items[k].width,items[k].height))):2048
  const size=Math.min(maxSize,2048,Math.max(chartSize,regionalSize))
  if(chroma&&!regional&&!charts.length&&image.width===size)
    return {map:layerMap(chroma,size,1),indices:{[faceChromaSlot]:0},size,grid:1,regional:false}
  // Small expression charts share slices on projects with large regional
  // maps. A full set of 24 charts should not require 24 additional 2K layers.
  let grid=1
  while(chartSize&&grid<4&&size%(2*grid)===0&&size>=chartSize*grid*2)grid*=2
  const depth=layers.length+Math.ceil(charts.length/(grid*grid))
  const pixels=new Uint8Array(size*size*4*depth),indices={},premultiplied={}
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  const mask=layers.find(k=>k.startsWith('mapChest')&&attachments[k]?.collar)
  const g=canvas.getContext('2d',{alpha:!!mask||!!charts.length,willReadFrequently:true})
  g.imageSmoothingQuality='high'
  for(let i=0;i<depth;i++){
    g.clearRect(0,0,size,size)
    if(i<layers.length){
      const key=layers[i]
      indices[key]=i
      if(key===faceChromaSlot){
        copyLayer(pixels,i*size*size*4,size,chroma)
        continue
      }
      // Preserve the original black backdrop when no alpha mask was used.
      if(!mask&&charts.length)g.fillRect(0,0,size,size)
      g.drawImage(items[key],0,0,size,size)
      if(chestKeys.some(c=>key==='mapChest'+c)&&attachments[key]?.collar===true){
        const channel=g.getImageData(0,0,size,size).data
        premultiplyLayerRGBA(channel)
        premultiplied[key]=true
        pixels.set(channel,i*size*size*4)
        continue
      }
    }else{
      const w=size/grid
      for(let j=0;j<grid*grid;j++){
        const key=charts[(i-layers.length)*grid*grid+j]
        if(!key)break
        indices[key]=i*grid*grid+j
        g.drawImage(items[key],j%grid*w,Math.floor(j/grid)*w,w,w)
      }
    }
    pixels.set(g.getImageData(0,0,size,size).data,i*size*size*4)
  }
  canvas.width=canvas.height=1
  return {map:layerMap(pixels,size,depth),indices,size,grid,regional,mask:indices[mask],premultiplied}
}
function layerMap(pixels,size,depth){
  const map=new T.DataArrayTexture(pixels,size,size,depth)
  map.name='Regional surface maps'
  map.minFilter=T.LinearMipmapLinearFilter;map.magFilter=T.LinearFilter
  map.generateMipmaps=true
  map.needsUpdate=true
  return map
}
// Extra samplers can exceed the WebGL minimum on a fully mapped figure.
// Keep the fitted texture in a separate slice of the existing array. Its
// alpha is height data, so avoid canvas premultiplication when resampling.
function copyLayer(pixels,offset,size,field){
  const source=Math.sqrt(field.length/4)
  if(size===source){pixels.set(field,offset);return}
  const input=new Uint32Array(field.buffer,field.byteOffset,field.length/4)
  const output=new Uint32Array(pixels.buffer,offset,size*size)
  const at=Uint32Array.from({length:size},(_,i)=>Math.floor((i+.5)*source/size))
  for(let y=0,k=0;y<size;y++){
    const row=source*at[y]
    for(let x=0;x<size;x++)output[k++]=input[row+at[x]]
  }
}
function appendField(base,field){
  const source=Math.sqrt(field.length/4)
  const size=base?.image.width??source
  if(!base)return layerMap(field,size,1)
  const {depth,data}=base.image
  // A mapped project may already have eight 2K layers. Keep one backing
  // store for those bytes. Switching back reuses the original slice.
  const length=size*size*4*(depth+1)
  let pixels
  if(!data.byteOffset&&data.buffer.byteLength===length)pixels=new Uint8Array(data.buffer)
  else{
    pixels=new Uint8Array(length)
    pixels.set(data)
    base.image.data=pixels.subarray(0,data.length)
  }
  base.dispose()
  copyLayer(pixels,data.length,size,field)
  return layerMap(pixels,size,depth+1)
}
export function createLayers(){
  const uniforms={
    collarLayer:{value:-1},customLayers:{value:null},footLayer:{value:-1},
    customChest:{value:new T.Vector3(-1,-1,-1)},customChestPremult:{value:new T.Vector3()},customKnit:{value:new T.Vector3(-1,-1,-1)},
    customCollar:{value:new T.Vector2(-1,-1)},customBlend:{value:0}
  }
  let current={},extra,combined
  function bind(field){
    combined?.dispose()
    extra=field
    combined=field?appendField(current.map,field):null
    uniforms.customLayers.value=combined??current.map??null
    uniforms.footLayer.value=combined?combined.image.depth-1:-1
  }
  function use(next={}){
    if(current.map!==next.map)current.map?.dispose()
    current=next
    uniforms.collarLayer.value=next.mask??-1
    bind(extra)
    const ids=layerSlots.map(k=>current.indices?.[k]??-1)
    for(const [i,k] of ['customChest','customKnit','customCollar'].entries())
      uniforms[k].value.fromArray(ids,i*3)
    uniforms.customChestPremult.value.fromArray(chestKeys.map(c=>current.premultiplied?.['mapChest'+c]?1:0))
  }
  function update(strength,field){
    if(field!==extra)bind(field)
    uniforms.customBlend.value=current.map&&current.regional!==false?strength:0
  }
  function dispose(){extra=undefined;use()}
  return {uniforms,use,update,dispose}
}

export const layerGLSL=`
uniform highp sampler2DArray customLayers;
uniform vec3 customChest,customChestPremult,customKnit;
uniform vec2 customCollar;
uniform float customBlend,collarLayer;
vec3 layerRGB(vec2 st,vec2 dx,vec2 dy,float layer){
  return textureGrad(customLayers,vec3(st,layer),dx,dy).rgb;
}
vec4 chestTexel(vec2 st,vec2 dx,vec2 dy,float layer,float premult){
  vec4 texel=textureGrad(customLayers,vec3(st,layer),dx,dy);
  if(premult<.5)return vec4(texel.rgb,1.);
  return vec4(clamp(texel.rgb/max(texel.a,.00001),0.,1.),texel.a);
}
vec3 layerN(vec3 n){
  vec3 t=n*2.-1.;
  return normalize(vec3(t.x,t.y*customGreen,max(.001,t.z)));
}
void customDetail(inout vec3 color,inout float cavity,inout CustomChannels c,float collar){
  if(customBlend<=0.)return;
  vec2 st=vec2(vTileUV.x*2.,1.-vTileUV.y);
  vec2 dx=dFdx(st),dy=dFdy(st);
  if(st.x>=1.)return;
  float chest=customBlend*collar;
  if(chest>0.){
    if(customChest.x>=0.){
      vec4 texel=chestTexel(st,dx,dy,customChest.x,customChestPremult.x);
      color=mix(color,sRGBTransferEOTF(vec4(texel.rgb,1.)).rgb,min(chest,customBlend*texel.a));
    }
    if(customChest.y>=0.){
      vec4 texel=chestTexel(st,dx,dy,customChest.y,customChestPremult.y);
      float coverage=min(chest,customBlend*texel.a);
      c.ts=normalize(mix(c.ts,layerN(texel.rgb),coverage));
      c.normalAmount=mix(c.normalAmount,1.,coverage);
    }
    if(customChest.z>=0.){
      vec4 texel=chestTexel(st,dx,dy,customChest.z,customChestPremult.z);
      cavity=mix(cavity,texel.r,min(chest,customBlend*texel.a));
    }
  }
}
// Underlayer maps can modulate the garment and its relief. The fitted panel's
// silhouette and opacity are independent of the imported mask.
void customFabric(inout vec3 cloth,inout CustomChannels c,float suit,float collar){
  if(customBlend<=0.)return;
  vec2 st=vec2(vTileUV.x*2.,1.-vTileUV.y);
  vec2 dx=dFdx(st),dy=dFdy(st);
  bool face=st.x<1.;
  vec2 ids=face?customCollar:customKnit.xy;
  float k=customBlend;
  if(face)k*=collar;
  else {
    st.x-=1.;
    if(customKnit.z>=0.)k*=layerRGB(st,dx,dy,customKnit.z).r;
  }
  if(suit*k<=0.)return;
  if(ids.x>=0.)cloth=mix(cloth,sRGBTransferEOTF(vec4(layerRGB(st,dx,dy,ids.x),1.)).rgb,k);
  if(ids.y>=0.){
    c.clothDirection=layerN(layerRGB(st,dx,dy,ids.y));
    c.clothNormal=k;
  }
}
`
