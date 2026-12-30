import {collarPoint,influence,placeFace} from '../../src/character/petite-face.js'
import {Matrix4} from 'three'
import {readArray} from '../../src/character/arrays.js'

// Fit the rig frame only to the fully weighted head. The shoulders belong
// to the body and vary with stature. No residual field goes into the pack.
function rigFrame(mesh,target,gains){
  const gram=new Matrix4().multiplyScalar(0),cross=new Matrix4().multiplyScalar(0)
  for(let v=0;v<gains.length;v++)if(gains[v]===1){
    const i=3*v,x=[100*mesh[i],100*mesh[i+1],100*mesh[i+2],1]
    for(let j=0;j<4;j++)for(let k=0;k<4;k++){
      gram.elements[j+4*k]+=x[j]*x[k]
      cross.elements[j+4*k]+=(j===3?1:target[i+j])*x[k]
    }
  }
  if(!(gram.determinant()>0))throw Error('Insufficient facial landmarks')
  const matrix=cross.multiply(gram.invert())
  if(!(matrix.determinant()>0))throw Error('Invalid facial frame')
  return matrix.transpose().elements.slice(0,12)
}

// Rewrite from an allowlist. Never copy the old native or mean block,
// including gaps or trailing bytes. The predictors contain derivatives.
export function rebaseFace(face,bytes,mesh,count,gains){
  const {parameters,layerBytes,jointNames}=face
  const size=count*3,joints=jointNames.length*3
  if(!Number.isSafeInteger(count)||count<1||gains.length!==count||mesh.length<size||
     !(mesh instanceof Float32Array)||!mesh.every(Number.isFinite)||
     !Number.isSafeInteger(layerBytes)||layerBytes<1||layerBytes>bytes.length||
     !parameters.native||!parameters.mean||'petiteFrame' in face||
     parameters.native[1]!==layerBytes)throw Error('Expected a pre-Petite face profile')
  const native=readArray(bytes,parameters.native),mean=readArray(bytes,parameters.mean)
  if(!(native instanceof Float32Array)||!(mean instanceof Float32Array)||
     native.length<size||mean.length<size+joints||!native.every(Number.isFinite)||!mean.every(Number.isFinite))throw Error('Invalid face dimensions')
  const petiteFrame=rigFrame(mesh,native,gains)
  const surface=new Float32Array(size)
  placeFace(surface,mesh,size,petiteFrame)
  const collar=calibrateCollar(surface,native,gains)
  const blocks=[bytes.subarray(0,layerBytes)],packed={}
  let start=layerBytes
  function add(name,type,data){
    packed[name]=[type,start,data.length]
    const pad=(4-data.byteLength%4)%4
    blocks.push(Buffer.from(data.buffer,data.byteOffset,data.byteLength),Buffer.alloc(pad))
    start+=data.byteLength+pad
  }
  add('attachments','f4',native.subarray(size))
  add('fitJoints','f4',mean.subarray(0,joints))
  add('fitAttachments','f4',mean.subarray(joints+size))
  for(const name of ['skinOffsets','skinIds','skinWeights','bindLocal','jointControlOffsets',
    'jointChannels','jointValues','parents','psdRows','psdCols','psdValues']){
    const ref=parameters[name]
    const span=readArray(bytes,ref)
    if(ref[1]<layerBytes+native.byteLength||ref[1]+span.byteLength>parameters.mean[1])
      throw Error('Rig field overlaps facial geometry')
    add(name,ref[0],span)
  }
  return {face:{...face,parameters:packed,petiteFrame,collar},bytes:Buffer.concat(blocks)}
}

// Interpolate the collar transition with a bounded number of local handles.
// Pivoted Cholesky adds the largest remaining error first. Prefer vertices
// with high face influence, since the body controls the shoulder seam.
function calibrateCollar(surface,target,gains){
  const points=[]
  for(let v=0;v<gains.length;v++){
    const p=collarPoint(surface,v,gains)
    if(p)points.push(p)
  }
  const residual=points.map(({v})=>[0,1,2].map(k=>target[3*v+k]-surface[3*v+k]))
  const columns=[],pivots=[],weights=[]
  while(columns.length<512){
    let max=.01,index=-1 // 0.1 mm in the fully weighted region
    for(let i=0;i<points.length;i++){
      const {v,fade}=points[i]
      const error=Math.hypot(...residual[i])*(.2+.8*gains[v])
      if(fade===1&&error>max){max=error;index=i}
    }
    if(index===-1)break
    const column=Float64Array.from(points,p=>influence(p,points[index]))
    for(const prior of columns){
      const factor=prior[index]
      for(let i=0;i<points.length;i++)column[i]-=factor*prior[i]
    }
    if(!(column[index]>1e-10))throw Error('Degenerate collar calibration')
    const root=Math.sqrt(column[index])
    const w=residual[index].map(x=>x/root)
    for(let i=0;i<points.length;i++){
      column[i]/=root
      for(let k=0;k<3;k++)residual[i][k]-=column[i]*w[k]
    }
    weights.push(w)
    columns.push(column)
    pivots.push(index)
  }
  // Convert the orthogonalized basis back to radial basis coefficients.
  for(let i=columns.length-1;i>=0;i--){
    for(let j=i+1;j<columns.length;j++)for(let k=0;k<3;k++)
      weights[i][k]-=columns[i][pivots[j]]*weights[j][k]
    for(let k=0;k<3;k++)weights[i][k]/=columns[i][pivots[i]]
  }
  return pivots.map((p,i)=>[points[p].v,...weights[i]])
}
