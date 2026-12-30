import {CommandError} from './errors.js'

// This wire format describes the welded skin only. Each XYZ triple is six
// bytes (signed, little endian, micrometres), exactly eight base64 characters.
// Every part ends at a vertex boundary. No padding or partial vectors.
export const headFieldVertices=24049,headFieldChunk=49152,headFieldLimitMm=8
const length=headFieldVertices*8,parts=Math.ceil(length/headFieldChunk)
const uploads=new WeakMap()
export const headFieldId=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)

function decode(offsets,part,data){
  const start=part*headFieldChunk
  if(typeof data!=='string'||data.length!==Math.min(headFieldChunk,length-start)||!/^[A-Za-z0-9+/]+$/.test(data))
    throw new CommandError('Invalid head field data. Restart at part 0 with unpadded base64 chunks.')
  const raw=atob(data),bytes=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
  const view=new DataView(bytes.buffer)
  for(let i=0,j=start/8*3;i<bytes.length;i+=6,j+=3){
    const x=view.getInt16(i,true),y=view.getInt16(i+2,true),z=view.getInt16(i+4,true)
    if(x*x+y*y+z*z>(headFieldLimitMm*1000)**2)
      throw new CommandError('Limit each head displacement vector to 8 mm. Restart at part 0.')
    offsets[j]=x/1000
    offsets[j+1]=y/1000
    offsets[j+2]=z/1000
  }
}

// Keep one field per mask snapshot, outside both the project and its history.
// A delayed packet for a different field cannot discard a newer upload.
export function stageHeadField(item,args){
  if(!item||typeof item!=='object'||!headFieldId(item.maskId)||args?.maskId!==item.maskId)
    throw new CommandError('Use the latest head mask for this character and Projects folder.')
  const {maskId,part,fieldId,data}=args
  let upload=uploads.get(item)
  if(part===0&&fieldId===undefined){
    upload={maskId,fieldId:crypto.randomUUID(),received:0,offsets:new Float32Array(headFieldVertices*3)}
  }else if(!upload||upload.maskId!==maskId||upload.received===parts||fieldId!==undefined&&fieldId!==upload.fieldId){
    throw new CommandError('Use the current head fieldId or restart at part 0.')
  }
  // A failed part of the active upload invalidates its prefix. Nothing is
  // readable until the whole field has passed the range and length checks.
  uploads.delete(item)
  if(part!==upload.received||part>0&&fieldId!==upload.fieldId||
    Object.keys(args).some(key=>!['maskId','part','fieldId','data'].includes(key)))
    throw new CommandError('Head field upload interrupted. Restart at part 0 and send each part in order with the returned fieldId.')
  decode(upload.offsets,part,data)
  const received=++upload.received
  uploads.set(item,upload)
  return {fieldId:upload.fieldId,part,received,complete:received===parts}
}

export function readHeadField(item,fieldId){
  const upload=uploads.get(item)
  if(!upload||upload.maskId!==item.maskId||upload.fieldId!==fieldId||upload.received!==parts)
    throw new CommandError('Stage a complete head field on the current mask before previewing it.')
  // Transferring a preview to the worker must not detach the staged buffer.
  return upload.offsets.slice()
}

export function clearHeadField(item){uploads.delete(item)}
