import {Vector3} from 'three'
import {linearPngStrips} from '../platform/linear-png.js'
import {fidelitySettings} from '../portrait/fidelity-settings.js'
import {faceRootLookup,paintRoot,fiberGroups as layers} from './fiber-roots.js'
import {hybridRibbons} from './fiber-hybrid.js'
import {projectFibers} from './fiber-projection.js'

const unit=v=>Math.max(0,Math.min(1,v))
const byte=v=>Math.round(unit(v)*255)
const word=v=>Math.round(unit(v)*65535)
const mix=(a,b,t)=>a+(b-a)*t

function variation(id){
  let h=2166136261
  for(const c of String(id))h=Math.imul(h^c.charCodeAt(0),16777619)
  return h>>>24
}

// Capture the displayed centre line in the same posed frame as the
// UV-split body. Do not use viewport-inflated ribbon widths or debug colors.
function collect(figure,settings,glb,skipBrows){
  const {body,portrait}=figure,lookup=faceRootLookup(body)
  const matrix=portrait.group.matrix,scale=matrix.getMaxScaleOnAxis()
  const hairs=[],retained=[],contacts=[],stats={}
  let missingUV=0
  portrait.face.traverse(mesh=>{
    const data=mesh.userData.faceFibers
    if(!data||!mesh.visible)return
    const {layer,roots,shavedRoots=[],segments,points,widths,colors,shavedColors}=data
    const group=layers.indexOf(layer)+1
    if(!group||glb&&layer==='lashes'||skipBrows&&layer==='brows')return
    if(!glb&&settings.fiberBakeGroup!=='all'&&layer!==settings.fiberBakeGroup)return
    const row=stats[layer]??={curves:0,shaved:0}
    const hybrid=settings.fiberOutput==='hybrid'
    const physical=hybrid?new Set(hybridRibbons(mesh)):null
    if(hybrid)row.ribbons=(row.ribbons??0)+physical.size
    const rgba=mesh.geometry.attributes.color
    const prefix={brows:'brow',vellus:'fuzz'}[layer]??layer
    const shadow=(settings[prefix+'RootShadow']??0)*.01
    for(const shaved of [false,true]){
      const cut=data.shaved&&!shavedRoots.length
      const list=shaved?(cut?roots:shavedRoots):(cut?[]:roots)
      const pigments=shaved?(shavedColors??colors):colors
      // Ribbons already carry the shaft, but the root recess and stubble
      // pigment belong on skin. Live brows show contact only when shaved.
      const contactOnly=glb&&!hybrid&&!shaved&&settings.fiberOutput!=='bake'
      if(contactOnly&&layer==='brows')continue
      for(const [i,root] of list.entries()){
        const uv=lookup(root)
        if(!uv)missingUV++
        const color=pigments?.length>=i*3+3?pigments.subarray(i*3,i*3+3):null
        // The brush and natural strand variation both modify the nominal
        // diameter. Use the same final millimetres as the preview marks.
        const diameter=root.diameter??settings[prefix+'DiameterMm']??.075
        const hair={group,uv,color,shadow,diameter,shaved,seed:variation(root.id),roughness:mesh.material?.roughness??.48,points:[]}
        if(shaved){row.shaved++;retained.push(hair);continue}
        if(contactOnly||physical?.has(i)){
          row.contacts=(row.contacts??0)+1
          contacts.push(hair)
          continue
        }
        let length=0,last
        for(let k=0;k<=segments;k++){
          const offset=i*(segments+1)+k
          const p=new Vector3().fromArray(points,offset*3).applyMatrix4(matrix).multiplyScalar(1000)
          const r=widths[offset]*scale*500
          if(!(r>=0&&Number.isFinite(r+p.x+p.y+p.z)))throw Error('Invalid facial hair curve. Refit the portrait and try again.')
          if(last)length+=p.distanceTo(last)
          const index=offset*2
          const pigment=rgba?.count>index?rgba.array.subarray(index*rgba.itemSize,index*rgba.itemSize+3):color
          const alpha=unit((rgba?.itemSize===4?rgba.getW(index):1)*(mesh.material?.opacity??1))
          hair.points.push({x:p.x,y:p.y,z:p.z,r,alpha,pigment,t:length})
          last=p
        }
        if(length>0)for(const p of hair.points)p.t/=length
        row.curves++;hairs.push(hair)
      }
    }
  })
  return {hairs,retained,contacts,stats,missingUV}
}

export function bakeFaceGroom(stage,geometry,size,glb=false,projection={}){
  const {figure,look}=stage
  if(look?.faceFidelity!==true||!figure.portrait||look.fiberOutput==='none')return
  const {body}=figure
  const count=body.baseIndex?.length
  if(!count||geometry.attributes.uv?.array.length!==count*2||
    geometry.attributes.position?.array.length!==count*3||geometry.index?.array.length!==body.indices?.length)
    throw Error('Facial hair requires the matching UV-split export surface.')
  const settings=fidelitySettings(look)
  const skipBrows=glb&&!!look.gameCards
  const {hairs,retained,contacts,stats,missingUV}=collect(figure,settings,glb,skipBrows)
  if(glb&&!hairs.length&&!retained.length&&!contacts.length)return
  const mode=settings.fiberBakeMode,reach=settings.fiberBakeReachMm,padding=glb?0:settings.fiberBakePadding
  const atlas=projectFibers(geometry,hairs,{size,reach,mode,padding,...projection})
  const rootSize=settings.fiberRootSize,footprint=settings.fiberRootPixels
  const warnings=[]
  if(missingUV)warnings.push(missingUV+' missing root coordinates. These follicles are omitted from root masks.')
  if(atlas.overlaps)warnings.push(atlas.overlaps+' overlapping UV samples. Nearest depth wins, with face order breaking ties.')
  if(atlas.invalid)warnings.push(atlas.invalid+' degenerate triangles were skipped.')
  const descriptor={version:1,section:'Face',tile:1001,uv:0,size,mesh:'posed export surface',
    output:settings.fiberOutput,layout:body.nativeOnly?'native':'source',mode,reachMm:reach,padding,
    rootSize,footprintPx:footprint,group:skipBrows?'all except brows and lashes':glb?'all except lashes':settings.fiberBakeGroup,
    groups:Object.fromEntries(layers.map((name,i)=>[i+1,name])),layers:stats,warnings}
  return {atlas,descriptor,hairs,retained,contacts,settings,geometry}
}

const linear=Float32Array.from({length:256},(_,i)=>i<=10?i/3294.6:((i/255+.055)/1.055)**2.4)
const srgb=Uint8Array.from({length:65536},(_,i)=>byte(i<=205?12.92*i/65535:1.055*(i/65535)**(1/2.4)-.055))

// Maps are stored bottom row first on the GPU, top row first in the PNG.
// Apply pigment in linear light before the ordinary atlas gutter dilation.
export function compositeGroom(groom,maps,width){
  const {atlas,retained,hairs,settings,geometry}=groom,{size}=atlas
  const [base,rough]=maps
  const pos=geometry.attributes.position.array,tex=geometry.attributes.uv.array
  const p=new Vector3(),q=p.clone(),r=p.clone()
  const cool=[.15,.105,.072]
  const falloff=x=>x>=1?0:1-x*x*(3-2*x)
  function contact({uv,color,shadow,diameter,shaved,group}){
    const layer=layers[group-1]
    if(!uv||!color||layer==='lashes'||!shaved&&layer==='brows')return
    const shade=layer==='beard'||layer==='mustache'?(settings.beardStubbleShade??45)*.01:0
    if(!shadow&&!shade)return
    // Estimate local pixels per mm from the area ratio of the attached
    // triangle. Do not let a sliver on a distorted chart flood the atlas.
    const [a,b,c]=uv.indices
    p.fromArray(pos,3*a);q.fromArray(pos,3*b).sub(p);r.fromArray(pos,3*c).sub(p)
    const area=q.cross(r).length()*1e6
    const u=tex[2*b]-tex[2*a],v=tex[2*b+1]-tex[2*a+1]
    const U=tex[2*c]-tex[2*a],V=tex[2*c+1]-tex[2*a+1]
    const density=Math.sqrt(2*Math.abs(u*V-v*U)/Math.max(1e-8,area))
    const radius=Math.max(1,Math.min(40,size*density*(layer==='vellus'?.36:.85)))
    const cx=uv.u*size-.5,cy=uv.v*size-.5
    const ink=(shaved?1.32:1)*Math.min(1.32,diameter/.09)
    const blur=1+8/(radius*radius)
    for(let y=Math.max(0,Math.ceil(cy-radius));y<=Math.min(size-1,cy+radius);y++){
      for(let x=Math.max(0,Math.ceil(cx-radius));x<=Math.min(size-1,cx+radius);x++){
        const i=(y*width+x)*4
        if(!base[i+3])continue
        const d=((cx-x)**2+(cy-y)**2)/(radius*radius)
        if(d>=1)continue
        const core=shadow*(.38*Math.exp(-d*58/blur)/blur+.1*falloff(d/.13))
        const halo=shade*falloff(d)
        for(let k=0;k<3;k++){
          const amount=ink*(1-Math.sqrt(color[k]))*(core+cool[k]*halo)
          base[i+k]=srgb[word(linear[base[i+k]]*Math.max(.13,1-amount))]
        }
      }
    }
  }
  retained.forEach(contact)
  groom.contacts?.forEach(contact)
  hairs.forEach(contact)
  atlas.each((tile,j,x,y)=>{
    const a=tile.opacity[j],i=((size-1-y)*width+x)*4
    if(!a||!base[i+3])return
    for(let k=0;k<3;k++){
      const result=linear[base[i+k]]*(1-tile.blend[5*j+4])+tile.blend[5*j+k]
      base[i+k]=srgb[word(result)]
    }
    rough[i+1]=byte(rough[i+1]/255*(1-a)+tile.blend[5*j+3])
  })
}

// Produce and compress one channel at a time. At 4K, retaining all
// uncompressed high-precision channels would cost hundreds of extra MB.
export function* groomMaps(groom){
  const {atlas,descriptor,hairs,retained}=groom,{size}=atlas
  const {rootSize,footprintPx}=descriptor
  for(const shaved of [false,true]){
    for(let start=0;start<layers.length;start+=3){
      const masks=new Map()
      function paint(hair){
        const {group,uv}=hair,k=group-1-start
        if(k<0||k>=3||!uv)return
        if(!masks.has(k))masks.set(k,new Uint8Array(rootSize**2))
        paintRoot(masks.get(k),rootSize,uv.u,uv.v,footprintPx)
      }
      if(!shaved){hairs.forEach(paint);groom.contacts?.forEach(paint)}
      retained.forEach(paint)
      const png=linearPngStrips(rootSize,3,8,(data,y,end)=>{
        for(const [k,mask] of masks)for(let i=y*rootSize,j=k;i<end*rootSize;i++,j+=3)data[j]=mask[i]
      })
      const name='Groom'+(start?'Fine':'')+(shaved?'Shaved':'Roots')
      yield {name,size:rootSize,bits:8,usage:(shaved?'Shaved only':'All follicles')+' RGB '+layers.slice(start,start+3).join(', '),
        png}
    }
  }
  const channels=[
    ['Coverage',1,16,'Projected area, independent of root masks and material opacity',
      (out,i,b,j)=>{out[i]=word(b.coverage[j])}],
    ['Depth',1,16,'Normalized from exterior to interior within the selected interval',
      (out,i,b,j)=>{out[i]=word(b.depth[j])}],
    ['Direction',3,8,'Signed tangent, bitangent, normal. Subtract 128 then divide by 127',
      (out,i,b,j)=>{for(let k=0;k<3;k++)out[i+k]=128+b.direction[3*j+k]}],
    ['RootUV',3,16,'Root U, root V, normalized arc length. See Attributes for validity',
      (out,i,b,j,hit)=>{
        const uv=hit.hair.uv
        if(uv){out[i]=word(uv.u);out[i+1]=word(uv.v)}
        out[i+2]=word(mix(hit.a.t,hit.b.t,b.t[j]))
      }],
    ['Attributes',3,8,'Group ID, stable variation byte, flags (1 pigment available, 2 root UV available). Sample nearest',
      (out,i,b,j,hit)=>{
        out[i]=hit.hair.group;out[i+1]=hit.hair.seed
        out[i+2]=(hit.a.pigment?1:0)+(hit.hair.uv?2:0)
      }],
    ['Pigment',3,16,'Unpremultiplied linear RGB',
      (out,i,b,j,hit)=>{
        if(hit.a.pigment)for(let k=0;k<3;k++)out[i+k]=word(mix(hit.a.pigment[k],hit.b.pigment[k],b.t[j]))
      }],
    ['Material',3,8,'Roughness, effective opacity including coverage, diameter in mm',
      (out,i,b,j,hit)=>{
        out[i]=byte(hit.hair.roughness);out[i+1]=byte(b.opacity[j])
        out[i+2]=byte(2*mix(hit.a.r,hit.b.r,b.t[j]))
      }]
  ]
  for(const [suffix,n,bits,usage,write] of channels){
    const png=linearPngStrips(size,n,bits,(data,from,to)=>{
      if(suffix==='Depth')data.fill(65535)
      atlas.each((b,j,x,y)=>write(data,((y-from)*size+x)*n,b,j,atlas.segments[b.segment[j]]),from,to)
    })
    yield {name:'Groom'+suffix,size,bits,usage,png}
  }
}
