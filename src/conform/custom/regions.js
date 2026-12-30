// Canonical roles preserve the serialized order of older pass fields.
const roles={body_only:'bodySurface',body_only_no_finger_toes:'bodyWithoutDigits',
  full_refinement:'wholeSurface',hands_feet:'handsAndFeet',toes_fingers:'digits',toes_fingers_invert:'withoutDigits'}
export const scanRole=name=>Object.hasOwn(roles,name)?roles[name]:name
export const scanSlot=(names,role)=>names.findIndex(name=>scanRole(name)===role)

// Scan passes work on the unsplit surface. Use the active body's smooth
// region influences so fingers and toes phase in after the coarse fit.
export function scanMasks({vertexCount:n,regions},faceCount,names){
  const {hand,foot}=regions
  if(hand?.length!==n||foot?.length!==n||faceCount>n)throw Error('Missing scan regions')
  const slots=names.map(scanRole),data=new Float32Array(names.length*n)
  for(let i=0;i<n;i++){
    const body=i>=faceCount?1:0
    const extremity=Math.min(1,hand[i]+foot[i])*body
    const digits=extremity*extremity
    const weights={bodySurface:body,bodyWithoutDigits:body-digits,wholeSurface:1,
      handsAndFeet:extremity,digits,withoutDigits:1-digits}
    for(let j=0;j<names.length;j++){
      const value=weights[slots[j]]
      if(!(value>=0&&value<=1))throw Error('Invalid scan region')
      data[j*n+i]=value
    }
  }
  return new Uint8Array(data.buffer)
}

// The worker takes ownership of its buffer. Always return a fresh copy,
// including when reopening a project using the original local cache.
export function decodeScanPasses(record,n,names){
  const size=names.length*n
  let out
  if(record.version===undefined&&record.masks instanceof Float32Array&&record.masks.length===size)
    out=record.masks.slice()
  else{
    const {fields}=record
    const digits=scanSlot(names,'digits'),inverse=scanSlot(names,'withoutDigits')
    if(record.version!==1||!(fields instanceof Float32Array)||fields.length!==size-n||
       digits<0||inverse<0||new Set(names.map(scanRole)).size!==names.length)throw Error('Invalid scan pass layout')
    out=new Float32Array(size)
    out.set(fields.subarray(0,inverse*n))
    out.set(fields.subarray(inverse*n),(inverse+1)*n)
    for(let i=0;i<n;i++)out[inverse*n+i]=1-out[digits*n+i]
  }
  if(!out.every(x=>x>=0&&x<=1))throw Error('Invalid scan pass value')
  return out
}
