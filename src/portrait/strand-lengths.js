// Optional neutral-space lengths at stable follicle IDs. Each six-byte
// record holds a uint32 ID and uint16 multiplier in 1/32767 units. Missing
// roots keep their natural cut. Only rebuild the index after a field swap.
const cache=new WeakMap()
let revision=0
const unit=32767
const limit=layer=>layer==='brow'?5120:layer==='beard'||layer==='mustache'?160000:0
const valid=(layer,id)=>layer==='brow'?id<5120:id%2===0

function base64(bytes){
  let binary=''
  for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(binary)
}

export function encodeLengths(layer,rows){
  const count=rows.length
  if(!count)return
  if(count>limit(layer))throw Error('Too many strand length samples.')
  const bytes=new Uint8Array(6*count),view=new DataView(bytes.buffer)
  let last=-1
  for(const [i,[id,k]] of [...rows].sort((a,b)=>a[0]-b[0]).entries()){
    if(!Number.isInteger(id)||id<=last||id>0xffffffff||!valid(layer,id)||!Number.isFinite(k)||!(k>0&&k<=2))
      throw Error('Invalid strand length sample.')
    view.setUint32(6*i,id,true)
    view.setUint16(6*i+4,Math.max(1,Math.round(k*unit)),true)
    last=id
  }
  return {version:1,data:base64(bytes).match(/.{1,2048}/g)}
}

export function decodeLengths(layer,field){
  const max=limit(layer)
  if(!max||field?.version!==1||!Array.isArray(field.data)||!field.data.length||field.data.length>Math.ceil(max/256))return null
  const prior=cache.get(field)
  if(prior?.layer===layer&&prior.data===field.data)return prior
  if(field.data.some(part=>typeof part!=='string'||!part.length||part.length>2048))return null
  const encoded=field.data.join('')
  let binary
  try{binary=atob(encoded)}catch{return null}
  if(!binary.length||binary.length%6||binary.length>6*max||btoa(binary)!==encoded)return null
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0))
  const view=new DataView(bytes.buffer),scales=new Map()
  let last=-1
  for(let i=0;i<bytes.length;i+=6){
    const id=view.getUint32(i,true),k=view.getUint16(i+4,true)
    if(id<=last||!valid(layer,id)||!k||k>2*unit)return null
    scales.set(id,k/unit)
    last=id
  }
  const decoded={layer,data:field.data,revision:++revision,scales}
  cache.set(field,decoded)
  return decoded
}

export function strandLengths(look,layer){
  const field=look.faceFidelity&&look.faceGroomPhoto?.lengths?.[layer]
  if(field)return decodeLengths(layer,field)
}

// Replace cut data on the receiving copy only. A new lower-face density
// grid can discard the old site's IDs without touching the other layers.
export function replaceStrandLengths(photo,layer,field){
  if(!field&&!photo.lengths?.[layer])return
  const lengths={...photo.lengths}
  if(field)lengths[layer]=field
  else delete lengths[layer]
  if(Object.keys(lengths).length)photo.lengths=lengths
  else delete photo.lengths
}
