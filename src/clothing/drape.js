import {bodySurface} from '../head/body-surface.js'
import {isPullover} from './definitions.js'
import {requestBake} from './bake-request.js'

// A bake is a displacement field over the authored cut. Keep it separate from
// live pins and material edits. Re-baking always starts from the original fit.
const seed=2166136261
const scale=100000 // 0.01 mm
function hash(values,factor=1,h=seed){
  for(let i=0;i<values.length;i++)h=Math.imul(h^Math.round(values[i]*factor),16777619)
  return (h>>>0).toString(16).padStart(8,'0')
}
export const fullFitKey=rest=>hash(rest,10000)
export function fitKey(rest,body,item){
  // Headwear and imported patterns can depend on the portrait itself.
  const anchor=body.engine==='epic'&&!['custom','glasses','beanie','projectGarment'].includes(item.type)?body.anchor:null
  return hash(bodySurface(rest,anchor,item.type!=='skirt'),10000)
}
export function cutKey(rest,cut,type,fit=fullFitKey(rest)){
  // The sweater front can be recut without changing a single index.
  // Keep old offsets suspended and leave other garments' keys intact.
  // The neutral pleat layout supersedes the pre-swept hem. Salt its
  // topology only, as the pattern positions depend on the current pose.
  // Seated and standing pleats have the same indices, but their displacements
  // are defined in different rest frames. Never carry a drape across them.
  const topology=hash(cut.indices,1,cut.lap?seed+2:type==='pleated'?seed+1:seed)
  return fit+(isPullover(type)?hash(cut.positions,10000,parseInt(topology,16)):topology)
}
export function drapeKey(cutId,item,pattern=item.pattern,bands){
  const settings=Object.values(item.regions).map(r=>[r.fit,r.physical])
  const inputs=[item.type,settings]
  if(item.type==='sandTop')inputs.push('measured-chest-1')
  if(item.type==='sweater')inputs.push('foldover-1')
  if(pattern?.pleats)inputs.push('pressed-pleats-1')
  if(pattern)inputs.push(pattern)
  if(bands?.length)inputs.push(bands)
  const key=cutId+hash(new TextEncoder().encode(JSON.stringify(inputs)))
  // Previous previews only used elastic for skin contact. Recompute those
  // with a free elastic edge, preserving any matching artist-saved bake.
  if(item.drape?.key!==key&&pattern?.panels?.some(p=>p.points.some(q=>
    !q.pin&&q.elastic?.enabled&&q.elastic.strength>0))){
    return cutId+hash(new TextEncoder().encode('edge-elastic-1'),1,parseInt(key.slice(-8),16))
  }
  return key
}

export function normalizeDrape(record){
  const {version,key,rotations,offsets}=record??{}
  if(version!==1||typeof key!=='string'||!/^[a-f0-9]{24}$/.test(key)||
    !Array.isArray(rotations)||!rotations.length||rotations.length%4||rotations.length>16384||
    !rotations.every(x=>Number.isFinite(x)&&Math.abs(x)<=1.001)||
    typeof offsets!=='string'||!offsets.length||offsets.length%8||offsets.length>800000||
    /[^A-Za-z0-9+/]/.test(offsets))throw Error('Invalid garment bake.')
  return {version,key,rotations:rotations.slice(),offsets}
}
export function packDrape({key,base,rotations},positions){
  if(!Array.isArray(positions)||positions.length!==base.length)throw Error('NeDO returned a different garment mesh.')
  const bytes=new Uint8Array(base.length*2),view=new DataView(bytes.buffer)
  for(let i=0;i<base.length;i++){
    const n=Math.round((positions[i]-base[i])*scale)
    if(!Number.isFinite(positions[i])||!Number.isFinite(n)||Math.abs(n)>32767)throw Error('NeDO returned an unstable drape.')
    view.setInt16(i*2,n,true)
  }
  let binary=''
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return normalizeDrape({version:1,key,rotations:Array.from(rotations),offsets:btoa(binary)})
}
export function readDrape(record){
  const data=atob(record.offsets),delta=new Float32Array(data.length/2)
  for(let i=0;i<delta.length;i++){
    const low=data.charCodeAt(i*2),high=data.charCodeAt(i*2+1)
    delta[i]=((low|high<<8)<<16>>16)/scale
  }
  return delta
}

export function solveDrape(input,signal,progress,rebuild=false,interactive=true){
  return requestBake('/api/clothing/bake',input,signal,progress,rebuild,msg=>{
    if(!Array.isArray(msg.positions)||msg.positions.length!==input.positions.length||!msg.positions.every(Number.isFinite))
      throw Error('Invalid garment fit.')
    return msg
  },interactive)
}
