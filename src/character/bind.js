import {buildBodyTree} from './body-tree.js'

// Forward kinematics of the learned local rest channels. Keep world
// transforms in double precision until storing the rig's float32 palette.
export function composeFaceBind(data){
  const {parents,bindLocal}=data
  const n=parents.length
  if(!n||bindLocal.length!==n*9||!bindLocal.every(Number.isFinite))throw Error('Invalid facial bind channels')
  const rotations=new Float64Array(n*9),origins=new Float64Array(n*3)
  const half=Math.PI/360
  for(let i=0;i<n;i++){
    const parent=parents[i],j=9*i,p=9*parent
    if(i&&(parent<0||parent>=i))throw Error('Unordered facial joints')
    const a=bindLocal[j+3]*half,b=bindLocal[j+4]*half,c=bindLocal[j+5]*half
    const sx=Math.sin(a),cx=Math.cos(a),sy=Math.sin(b),cy=Math.cos(b),sz=Math.sin(c),cz=Math.cos(c)
    const x=cz*(cy*sx)-sz*(sy*cx),y=cz*(sy*cx)+sz*(cy*sx)
    const z=sz*(cx*cy)-cz*(sx*sy),w=cz*(cx*cy)+sz*(sx*sy)
    const local=[x*x-y*y-z*z+w*w,2*(x*y-z*w),2*(x*z+y*w),
      2*(x*y+z*w),y*y-x*x-z*z+w*w,2*(y*z-x*w),
      2*(x*z-y*w),2*(y*z+x*w),-x*x-y*y+z*z+w*w]
    if(!i){rotations.set(local);origins.set(bindLocal.subarray(0,3));continue}
    for(let r=0;r<3;r++){
      const k=p+3*r,u=rotations[k],v=rotations[k+1],t=rotations[k+2]
      origins[3*i+r]=origins[3*parent+r]+u*bindLocal[j]+v*bindLocal[j+1]+t*bindLocal[j+2]
      for(let d=0;d<3;d++)rotations[j+3*r+d]=u*local[d]+v*local[d+3]+t*local[d+6]
    }
  }
  data.bindRot=Float32Array.from(rotations)
  data.bindOrigin=Float32Array.from(origins)
}

function sparse(starts,ids,weights,rows,cols){
  if(starts.length!==rows+1||starts[0]!==0||starts[rows]!==ids.length||
     ids.length!==weights.length||!weights.every(Number.isFinite)||
     ids.some(x=>x>=cols)||starts.some((x,i)=>i&&x<starts[i-1]))
    throw Error('Invalid sparse rig')
}

function checkCurves({psdRows,psdCols,psdValues,psdCurveOffsets:offsets}){
  if(!(psdRows instanceof Uint16Array)||!(psdCols instanceof Uint16Array)||!(psdValues instanceof Float32Array)||
     !(offsets instanceof Uint32Array)||offsets.length<2||offsets[0]||offsets.at(-1)!==psdRows.length||
     psdCols.some(i=>i>=263)||psdValues.some(v=>v<=0))throw Error('Invalid corrective curves')
  for(let r=1;r<offsets.length;r++){
    const start=offsets[r-1],end=offsets[r]
    if(end<start+3||end>psdRows.length||start&&psdRows[start]<=psdRows[start-1])
      throw Error('Invalid corrective span')
    const seen=new Set()
    let slope=1
    for(let i=start;i<end;i++){
      if(psdRows[i]!==psdRows[start]||seen.has(psdCols[i]))throw Error('Invalid corrective controls')
      seen.add(psdCols[i])
      if(i<end-1)slope*=psdValues[i]
    }
    if(!slope||!Number.isFinite(Math.fround(slope+psdValues[end-1])))throw Error('Invalid corrective gain')
  }
}

export function checkRig(info,data){
  const n=data.jointNames.length,face=info.id==='face'
  const generated=info.bodyTree!==undefined
  if(Object.hasOwn(data,'segmentDrivers')||Object.hasOwn(info.parameters,'segmentDrivers'))
    throw Error('Invalid procedural body hierarchy')
  if(generated){
    if(info.id!=='body'||Object.hasOwn(info.parameters,'parents')||Object.hasOwn(data,'parents'))
      throw Error('Invalid procedural body hierarchy')
    Object.assign(data,buildBodyTree(data.jointNames,info.bodyTree))
  }
  const keys=face?['skinOffsets','skinIds','skinWeights','bindLocal','parents',
    ...(info.petite?['attachments','fitAttachments','fitJoints']:['native','mean']),
    'jointControlOffsets','jointChannels','jointValues','psdRows','psdCols','psdValues']:
    ['offsets','jointIds','weights','jointRotation']
  if(!face&&!generated)keys.push('parents')
  if(face&&data.psdCurveOffsets!==undefined)keys.push('psdCurveOffsets')
  for(const key of keys){
    if(!Object.hasOwn(info.parameters,key)||info.parameters[key][1]<info.layerBytes)
      throw Error('Missing learned rig field '+key)
  }
  if(!n||data.parents.length!==n||data.parents[0]!== (face?0:-1)||
     data.parents.some((p,i)=>i&&(p<0||p>=i)))throw Error('Invalid learned hierarchy')
  if(face){
    const {native,mean,psdRows,psdCols,psdValues}=data
    if(!native.every(Number.isFinite)||!mean.every(Number.isFinite)||native.length%3||mean.length%3||
       psdRows.length!==psdCols.length||psdRows.length!==psdValues.length||
       psdRows.some(i=>i<263||i>=808)||psdCols.some(i=>i>=826||i>=263&&i<808)||
       !psdValues.every(Number.isFinite))throw Error('Invalid facial parameters')
    if(info.parameters.psdCurveOffsets)checkCurves(data)
    sparse(data.skinOffsets,data.skinIds,data.skinWeights,native.length/3,n)
    sparse(data.jointControlOffsets,data.jointChannels,data.jointValues,808,9*n)
  }else{
    if((!info.student[0]?.position&&!data.originRaw)||data.jointRotation.length!==4*n||
       !data.jointRotation.every(Number.isFinite))throw Error('Invalid body parameters')
    sparse(data.offsets,data.jointIds,data.weights,data.vertexCount,n)
  }
}
