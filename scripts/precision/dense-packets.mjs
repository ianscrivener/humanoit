// With an already paired MCP SDK client, after inspecting humanoit_head_mask:
//   const fieldId=await uploadHeadField(client,maskId,offsetsMm,{maxDistanceMm:4})
// Keep field bytes private. Staging never applies a fit or writes a project.
import {Buffer} from 'node:buffer'
import {headFieldChunk,headFieldId,headFieldLimitMm,headFieldVertices} from '../../src/automation/head-field.js'

// Flat XYZ distances in mm in the registered head frame, indexed by welded
// skin vertex. Validate the *whole* field before sending even the first part.
function encode(offsetsMm,{maxDistanceMm=headFieldLimitMm}={}){
  if(!Number.isFinite(maxDistanceMm)||maxDistanceMm<=0||maxDistanceMm>headFieldLimitMm)
    throw Error('Set maxDistanceMm above zero and at most 8 mm.')
  if(!(Array.isArray(offsetsMm)||ArrayBuffer.isView(offsetsMm))||offsetsMm.length!==headFieldVertices*3)
    throw Error('Supply three offsets per welded head vertex.')
  const bytes=Buffer.alloc(offsetsMm.length*2)
  for(let i=0;i<offsetsMm.length;i+=3){
    const x=offsetsMm[i],y=offsetsMm[i+1],z=offsetsMm[i+2]
    if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||Math.hypot(x,y,z)>maxDistanceMm)
      throw Error('Invalid head displacement at vertex '+i/3+'. Use finite XYZ vectors up to '+maxDistanceMm+' mm.')
    let a=Math.round(x*1000),b=Math.round(y*1000),c=Math.round(z*1000)
    // At the limit, rounding each axis independently can leave the sphere.
    if(a*a+b*b+c*c>(maxDistanceMm*1000)**2){
      a=Math.trunc(x*1000);b=Math.trunc(y*1000);c=Math.trunc(z*1000)
    }
    bytes.writeInt16LE(a,i*2)
    bytes.writeInt16LE(b,i*2+2)
    bytes.writeInt16LE(c,i*2+4)
  }
  return bytes.toString('base64')
}

// A custom client must add the first receipt's fieldId to later packets.
export function* densePackets(maskId,offsetsMm,options){
  if(!headFieldId(maskId))throw Error('Use a maskId from humanoit_head_mask.')
  const encoded=encode(offsetsMm,options)
  for(let i=0;i<encoded.length;i+=headFieldChunk)
    yield {maskId,part:i/headFieldChunk,data:encoded.slice(i,i+headFieldChunk)}
}

export async function uploadHeadField(client,maskId,offsetsMm,options){
  let fieldId
  for(const packet of densePackets(maskId,offsetsMm,options)){
    const args=fieldId?{...packet,fieldId}:packet
    const reply=await client.callTool({name:'humanoit_stage_head_field',arguments:args})
    if(reply.isError)throw Error(reply.content?.[0]?.text||'Head field staging failed.')
    const row=reply.structuredContent
    if(!headFieldId(row?.fieldId)||fieldId&&row.fieldId!==fieldId||row.part!==packet.part||
      row.received!==packet.part+1||row.complete!==(packet.part===3))
      throw Error('Unexpected head field receipt. Restart at part 0.')
    fieldId=row.fieldId
  }
  return fieldId
}
