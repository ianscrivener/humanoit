// Sorted, sparse neutral-surface sites. V1 stores [uint32 ID, uint16
// probability, uint8 side variation] little endian. Absent IDs in a fitted
// layer have zero density. No photo, landmarks or camera data are stored.
const cache=new WeakMap()
let revision=0

export function decodeBeardSites(field){
  if(field?.version!==1||!Array.isArray(field.data)||!field.data.length||field.data.length>684)return null
  const prior=cache.get(field)
  if(prior?.data===field.data)return prior
  if(field.data.some(part=>typeof part!=='string'||part.length>2048||!part.length))return null
  const encoded=field.data.join('')
  let binary
  try{binary=atob(encoded)}catch{return null}
  if(!binary.length||binary.length%7||btoa(binary)!==encoded)return null
  const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0))
  const view=new DataView(bytes.buffer),sites=new Map()
  let last=-1
  for(let i=0;i<bytes.length;i+=7){
    const id=view.getUint32(i,true),density=view.getUint16(i+4,true)
    if(id<=last||id%2||!density)return null
    sites.set(id,{density:2*density/65535,variation:bytes[i+6]/255})
    last=id
  }
  const decoded={data:field.data,revision:++revision,sites}
  cache.set(field,decoded)
  return decoded
}

export function fittedSites(look,layer){
  if(!look.faceFidelity||layer==='fuzz')return
  const field=look.faceGroomPhoto?.[layer+'Sites']
  if(field)return decodeBeardSites(field)
}
