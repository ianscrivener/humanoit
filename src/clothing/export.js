import * as T from 'three'
import {MeshBVH} from 'three-mesh-bvh'
import {garmentUniforms,shaderOptions,preserveCutoutSampling} from './shader.js'
import {bakeKnit} from './knit-export.js'
import {weaveMaps} from './weave-export.js'

// A posed export samples the animated surface once. Its four influences let
// DCC tools pose that snapshot. Dynamic cloth still needs its own simulation.
function skin(count){
  return {
    skinIndex:new T.BufferAttribute(new Uint16Array(count*4),4),
    skinWeight:new T.BufferAttribute(new Float32Array(count*4),4)
  }
}

function blend(src,dst,i,indices,factors){
  const combined=new Map()
  for(let k=0;k<indices.length;k++){
    if(!(factors[k]>0))continue
    const start=indices[k]*4
    for(let j=start;j<start+4;j++){
      const w=src.skinWeight.array[j]*factors[k]
      if(!(w>0))continue
      const id=src.skinIndex.array[j]
      combined.set(id,(combined.get(id)||0)+w)
    }
  }
  const best=Array.from(combined).sort((a,b)=>b[1]-a[1]).slice(0,4)
  const sum=best.reduce((s,[,w])=>s+w,0)
  if(!(sum>0))throw Error('No supporting skin weights for a garment vertex.')
  for(let j=0;j<best.length;j++){
    dst.skinIndex.array[4*i+j]=best[j][0]
    dst.skinWeight.array[4*i+j]=best[j][1]/sum
  }
}

// Use the UV-split topology to preserve both copies of texture boundaries.
// Do this after the atlas bake. Its vertex inputs use the original body IDs.
export function refineExportSurface(g,patch){
  const {base,weld,index,parents}=patch.uvLayout()
  const count=weld.length
  const uv=new Float32Array(count*2),positions=new Float32Array(count*3),normals=new Float32Array(count*3)
  uv.set(g.attributes.uv.array)
  const native=g.attributes.uv1&&new Float32Array(count*2)
  if(native)native.set(g.attributes.uv1.array)
  const rig=g.attributes.skinWeight&&skin(count)
  if(rig)for(const [key,a] of Object.entries(rig))a.array.set(g.attributes[key].array)
  for(let i=0;i<count;i++){
    for(let j=0;j<3;j++){
      positions[3*i+j]=patch.positions[3*weld[i]+j]
      normals[3*i+j]=patch.normals[3*weld[i]+j]
    }
    if(i<base)continue
    const k=2*(i-base),a=parents[k],b=parents[k+1]
    uv[2*i]=(uv[2*a]+uv[2*b])*.5
    uv[2*i+1]=(uv[2*a+1]+uv[2*b+1])*.5
    if(native)for(let j=0;j<2;j++)native[2*i+j]=.5*(native[2*a+j]+native[2*b+j])
    if(rig)blend(rig,rig,i,[a,b],[.5,.5])
  }
  g.setIndex(new T.BufferAttribute(index.slice(),1))
  g.setAttribute('position',new T.BufferAttribute(positions,3))
  g.setAttribute('normal',new T.BufferAttribute(normals,3))
  g.setAttribute('uv',new T.BufferAttribute(uv,2))
  if(native)g.setAttribute('uv1',new T.BufferAttribute(native,2))
  if(rig)for(const [key,a] of Object.entries(rig))g.setAttribute(key,a)
}

// Fit GLB retains the original support triangles. Reuse them on the final
// skeleton so a sleeve near the torso never jumps to the opposing surface.
export function importBinder(body,surface){
  const row=new Int32Array(body.anchor.length/3).fill(-1)
  for(let i=0;i<body.baseIndex.length;i++)row[body.baseIndex[i]]=i
  return (geometry,samples)=>{
    const n=geometry.attributes.position.count,dst=skin(n)
    if(samples.length!==n)throw Error('Imported garment fit does not match its mesh.')
    for(let i=0;i<n;i++){
      const {ids,coeff}=samples[i]
      const indices=ids.map(id=>row[id])
      if(indices.some(index=>!(index>=0)))throw Error('Missing body vertex for a fitted garment.')
      blend(surface.attributes,dst,i,indices,coeff)
    }
    geometry.setAttribute('skinIndex',dst.skinIndex)
    geometry.setAttribute('skinWeight',dst.skinWeight)
  }
}

export function garmentBinder(body){
  const bvh=new MeshBVH(body,{indirect:true,maxLeafTris:10})
  const p=new T.Vector3(),q=new T.Vector3(),hit={},tri=new T.Triangle()
  const position=body.attributes.position
  return geometry=>{
    const points=geometry.attributes.position,dst=skin(points.count)
    for(let i=0;i<points.count;i++){
      p.fromBufferAttribute(points,i)
      if(!bvh.closestPointToPoint(p,hit))throw Error('Could not fit the garment to this body.')
      const k=3*hit.faceIndex,idx=body.index.array
      const ids=[idx[k],idx[k+1],idx[k+2]]
      tri.setFromAttributeAndIndices(position,...ids)
      if(!tri.getBarycoord(hit.point,q))q.set(1,0,0)
      blend(body.attributes,dst,i,ids,q.toArray())
    }
    geometry.setAttribute('skinIndex',dst.skinIndex)
    geometry.setAttribute('skinWeight',dst.skinWeight)
  }
}

export function garmentOwner(obj,root){
  for(let node=obj;node&&node!==root;node=node.parent){
    const info=node.userData.ultrahumanGarment
    if(info)return info
  }
}

export function garmentName(owner,obj){
  // OBJ records are newline-delimited. Garment names are user-editable.
  const name=owner.name||owner.type||'Garment'
  return (obj.name&&obj.name!==name?name+' · '+obj.name:name).replace(/[\r\n]/g,' ')
}

// Tears deactivate individual triangles in fixed-capacity index buffers.
// Remove them from exported primitives while preserving region boundaries.
export function compactGarment(g){
  if(!g.index)return true
  const indices=g.index.array,groups=g.groups.slice()
  g.clearGroups()
  let used=0
  for(const group of groups.length?groups:[{start:0,count:indices.length}]){
    const before=used
    for(let i=group.start;i<group.start+group.count;i+=3){
      const a=indices[i],b=indices[i+1],c=indices[i+2]
      if(a===b||b===c||a===c)continue
      indices[used++]=a;indices[used++]=b;indices[used++]=c
    }
    if(groups.length&&used!==before)g.addGroup(before,used-before,group.materialIndex)
  }
  if(used!==indices.length)g.setIndex(new T.BufferAttribute(indices.slice(0,used),1))
  return used>0
}

// glTF combines opacity with base color, and roughness with metallic.
// Keep the original UV scale and repack the shader's red-channel masks.
function packMaps(src,mask,roughness=false){
  const w=Math.max(src?.image.width||1,mask.image.width)
  const h=Math.max(src?.image.height||1,mask.image.height)
  const canvas=document.createElement('canvas')
  canvas.width=w;canvas.height=h
  const c=canvas.getContext('2d',{willReadFrequently:true})
  c.drawImage(mask.image,0,0,w,h)
  const channel=c.getImageData(0,0,w,h).data
  c.fillStyle='#fff';c.fillRect(0,0,w,h)
  if(src)c.drawImage(src.image,0,0,w,h)
  const out=c.getImageData(0,0,w,h)
  for(let i=0;i<channel.length;i+=4)out.data[i+(roughness?1:3)]=channel[i]
  c.putImageData(out,0,0)
  const tex=new T.CanvasTexture(canvas)
  if(!roughness)tex.colorSpace=T.SRGBColorSpace
  return tex
}

const kind=u=>shaderOptions[u.g_kind.value][0]
const sheer=u=>['hosiery','silk','lace'].includes(kind(u))

function texturePixels(tex){
  if(!tex)return null
  const {width,height}=tex.image
  let {data}=tex.image
  if(!data){
    const canvas=document.createElement('canvas')
    canvas.width=width;canvas.height=height
    const c=canvas.getContext('2d')
    c.drawImage(tex.image,0,0)
    data=c.getImageData(0,0,width,height).data
  }
  return {data,width,height,offset(x,y){
    const j=Math.floor((y-Math.floor(y))*height)
    return 4*((tex.flipY?height-1-j:j)*width+Math.floor((x-Math.floor(x))*width))
  }}
}

// The skirt's second UV coordinate is distance from its cut edge, in metres.
// A single column is enough unless a print or an opacity mask must be baked
// into the same GLB base texture. Keep their tiling independent of the trim.
function stripedHem(u,dye,geometry){
  const print=texturePixels(u.g_colorMap.value),mask=texturePixels(u.g_opacityMap.value)
  const uv=geometry?.attributes.uv,scale=u.g_mapScale.value
  let left=0,right=1,top=1
  if((print||mask)&&uv){
    for(let i=0;i<uv.count;i++){
      left=Math.min(left,uv.getX(i))
      right=Math.max(right,uv.getX(i))
      top=Math.max(top,uv.getY(i))
    }
  }
  const span=right-left
  const angle=T.MathUtils.degToRad(u.g_rotation.value)
  const cos=scale*Math.cos(angle),sin=scale*Math.sin(angle)
  const samples=Math.max(print?.width??0,mask?.width??0)*Math.abs(cos)+Math.max(print?.height??0,mask?.height??0)*Math.abs(sin)
  const w=Math.min(2048,Math.max(1,Math.ceil(span*samples)))
  const h=2048,mm=1000*top/h
  const pixels=new Uint8Array(w*h*4)
  const width=u.g_stripeWidth.value,gap=u.g_stripeGap.value,offset=u.g_stripeOffset.value
  const row=new T.Color(),thread=u.g_stripeColor.value
  const linear=print&&Array.from({length:256},(_,i)=>row.setHex(i<<16).r)
  const encode=print&&Uint8Array.from({length:4097},(_,i)=>row.setRGB(i/4096,0,0).getHex()>>16)
  for(let y=0;y<h;y++){
    const v=(y+.5)*top/h,d=v*1000-offset-width*.5
    const border=Math.min(Math.abs(d),Math.abs(d-width-gap))-width*.5
    const coverage=1-T.MathUtils.smoothstep(border,-mm*.5,mm*.5)
    row.copy(dye).lerp(thread,coverage)
    const rgb=row.getHex()
    for(let x=0,k=y*w*4;x<w;x++,k+=4){
      const s=left+(x+.5)*span/w,a=s*cos-v*sin,b=s*sin+v*cos
      if(print){
        const i=print.offset(a,b)
        pixels[k]=encode[Math.round(4096*row.r*linear[print.data[i]])]
        pixels[k+1]=encode[Math.round(4096*row.g*linear[print.data[i+1]])]
        pixels[k+2]=encode[Math.round(4096*row.b*linear[print.data[i+2]])]
      }else{
        pixels[k]=rgb>>16;pixels[k+1]=rgb>>8;pixels[k+2]=rgb
      }
      pixels[k+3]=mask?mask.data[mask.offset(a,b)]:255
    }
  }
  const tex=new T.DataTexture(pixels,w,h)
  tex.name='Woven hem'
  tex.colorSpace=T.SRGBColorSpace
  tex.minFilter=T.LinearMipMapLinearFilter;tex.magFilter=T.LinearFilter
  tex.generateMipmaps=true;tex.needsUpdate=true
  tex.repeat.set(1/span,1/top)
  tex.offset.set(-left/span,0)
  return tex
}

// Bake normal-incidence opacity at mesh vertices. View-dependent glints and
// individual stitches still require the editor shader. Several material regions
// can share a boundary vertex, so blend contributions along those edges.
export function garmentCoverage(g,material){
  if(!g.index||g.attributes.color)return
  const materials=Array.isArray(material)?material:[material]
  const {position,strain,damage}=g.attributes
  let sum,hits
  for(const {start,count,materialIndex} of g.groups.length?g.groups:[{start:0,count:g.index.count,materialIndex:0}]){
    const u=garmentUniforms(materials[materialIndex])
    if(!u||!sheer(u))continue
    sum??=new Float32Array(position.count)
    hits??=new Uint32Array(position.count)
    const lace=kind(u)==='lace',nylon=kind(u)==='hosiery'
    const coverage=nylon?(u.g_regionFoot.value?u.g_frostFootCoverage.value:u.g_frostBodyCoverage.value):1
    const clear=nylon?u.g_frostClearAtStretch.value:1
    for(let k=start;k<start+count;k++){
      const i=g.index.array[k],s=u.g_tensionMode.value&&strain?strain.getX(i):0
      const compression=T.MathUtils.smoothstep(-s,.003,.155)
      const density=lace?.19+.71*u.g_laceDensity.value:coverage*(1+.32*compression)/(1+1.6*clear*Math.max(0,s))
      const wear=damage?.getX(i)??0
      const remaining=(1-.35*T.MathUtils.smoothstep(wear,.28,.64))*(1-T.MathUtils.smoothstep(wear,.57,.91))
      sum[i]+=Math.min(1,density)*remaining
      hits[i]++
    }
  }
  if(!sum)return
  const rgba=new Uint8Array(4*position.count).fill(255)
  for(let i=0;i<hits.length;i++)if(hits[i])rgba[4*i+3]=Math.round(255*sum[i]/hits[i])
  g.setAttribute('color',new T.BufferAttribute(rgba,4,true))
}

export function garmentMaterials(){
  const cache=new Map(),maps=new Set(),fitted=new Set(),tiles=new Map()
  function knit(src,g,options){
    const name=options.name||'Stocking'
    try{
      const materials=bakeKnit(src,g,{...options,name},texturePixels,maps)
      for(const m of materials)fitted.add(m)
      return materials
    }catch(error){
      throw Error(`${name} could not be exported. ${error.message}`,{cause:error})
    }
  }
  function portable(src,geometry){
    if(Array.isArray(src))return src.map(m=>portable(m,geometry))
    const u=garmentUniforms(src)
    if(!u)return src
    if(cache.has(src))return cache.get(src)
    const m=src.clone()
    const cutout=!!src.defines.CLOTH_RIGID_SHOE_CUTOUT&&u.g_opacityMapSet.value
    m.transparent=!cutout&&(sheer(u)||m.opacity<1||u.g_opacityMapSet.value)
    if(cutout){m.alphaTest=.5;m.depthWrite=true}
    m.wireframe=false
    m.name=m.name.replace(/[\r\n]/g,' ')
    const tiled=(tex,repeat=u.g_mapScale.value)=>{
      tex.wrapS=tex.wrapT=T.RepeatWrapping
      tex.repeat.setScalar(repeat)
      tex.rotation=-T.MathUtils.degToRad(u.g_rotation.value)
      maps.add(tex)
      return tex
    }
    const color=u.g_colorMap.value
    if(kind(u)==='woven'&&u.g_stripedHem.value){
      m.map=stripedHem(u,m.color,geometry)
      m.color.set(0xffffff)
      maps.add(m.map)
    }else if(u.g_opacityMapSet.value)m.map=tiled(packMaps(color,u.g_opacityMap.value))
    else if(color)m.map=tiled(color.clone())
    if(cutout&&m.map)preserveCutoutSampling(m.map)
    if(u.g_normalMapSet.value){
      m.normalMap=tiled(u.g_normalMap.value.clone())
      m.normalScale.setScalar(u.g_normalStrength.value)
    }else if(u.g_weaveNormalMapSet.value){
      m.normalMap=tiled(u.g_weaveNormalMap.value.clone(),u.g_weaveTiling.value)
      m.normalScale.setScalar(u.g_weaveNormalStrength.value)
    }
    if(geometry?.attributes.uv&&(!m.map||!m.normalMap)){
      const weave=weaveMaps(kind(u),u,src.defines,tiles,maps)
      if(!m.map&&u.g_weaveContrast.value)m.map=weave.color()
      if(!m.normalMap&&u.g_weaveNormalStrength.value)m.normalMap=weave.normal()
    }
    if(u.g_roughnessMapSet.value)m.roughnessMap=m.metalnessMap=tiled(packMaps(null,u.g_roughnessMap.value,true))
    if(u.g_occlusionMapSet.value)m.aoMap=tiled(u.g_occlusionMap.value.clone())
    if(u.g_emissionMapSet.value){
      m.emissiveMap=tiled(u.g_emissionMap.value.clone(),u.g_emissionTiling.value)
      m.emissive.copy(u.g_emissionColor.value)
      m.emissiveIntensity=u.g_emissionPower.value
    }
    cache.set(src,m)
    return m
  }
  return {portable,knit,dispose(){
    for(const m of cache.values())m.dispose()
    for(const m of fitted)m.dispose()
    for(const tex of maps)tex.dispose()
  }}
}
