// Offline calibration of a local Petite profile. Keep the animation axes
// and all saved displacement units fixed, even when the bind is asymmetric.
import {Matrix4} from 'three'
import {readArray} from '../../src/character/arrays.js'
import {collarPoint,influence,placeFace} from '../../src/character/petite-face.js'

// Release a little of the horizontal correction at every collar handle,
// toward the fitted bind. Use a physical bound in centimetres so that large
// offsets near the shoulders do not amplify the change. Preserve height.
export function registerCollar({petiteFrame,collar},{originMesh},{native,mask}){
  if(!Array.isArray(collar)||collar.length>512)throw Error('Invalid collar fit')
  const surface=new Float32Array(mask.length*3)
  placeFace(surface,originMesh,surface.length,petiteFrame)
  const n=collar.length,x=new Float64Array(n),z=new Float64Array(n)
  const points=collar.map(([v],i)=>{
    const p=collarPoint(surface,v,mask)
    if(p?.fade!==1)throw Error('Unexpected collar handle')
    const dx=p.x-native[v*3],dz=p.z-native[v*3+2]
    const step=Math.min(.01,2**-18/Math.hypot(dx,dz))
    x[i]=dx*step
    z[i]=dz*step
    return p
  })
  // Solve the same compact kernel for both coordinates. Correct the
  // coefficients offline so no per-vertex displacement table is needed.
  const lower=Array.from({length:n},(_,i)=>new Float64Array(i+1))
  for(let i=0;i<n;i++)for(let j=0;j<=i;j++){
    let s=influence(points[i],points[j])
    for(let k=0;k<j;k++)s-=lower[i][k]*lower[j][k]
    if(i===j&&!(s>1e-10))throw Error('Degenerate collar fit')
    lower[i][j]=i===j?Math.sqrt(s):s/lower[j][j]
  }
  for(const a of [x,z]){
    for(let i=0;i<n;i++){
      for(let j=0;j<i;j++)a[i]-=lower[i][j]*a[j]
      a[i]/=lower[i][i]
    }
    for(let i=n-1;i>=0;i--){
      for(let j=i+1;j<n;j++)a[i]-=lower[j][i]*a[j]
      a[i]/=lower[i][i]
    }
    if(!a.every(Number.isFinite))throw Error('Invalid collar correction')
  }
  return collar.map(([v,a,b,c],i)=>[v,a+x[i],b,c+z[i]])
}

// Find the affine fit of the fully attached skull to the body's anchor.
// Constrain each coefficient to its closest representable step toward that
// solution. Applying the unconstrained fit would move legacy attachments.
export function registerFace({native,mask,fit,toothUV},{base}){
  if(!(fit instanceof Float32Array)||fit.length!==12||!fit.every(Number.isFinite)||
     native.length<3*mask.length||base.length<3*mask.length)throw Error('Invalid face registration')
  const gram=new Matrix4().multiplyScalar(0),cross=new Matrix4().multiplyScalar(0)
  for(let v=0;v<mask.length;v++)if(mask[v]===1){
    const i=3*v,x=[native[i],native[i+1],native[i+2],1]
    for(let a=0;a<4;a++)for(let b=0;b<4;b++){
      gram.elements[a+4*b]+=x[a]*x[b]
      cross.elements[a+4*b]+=(a===3?1:base[i+a])*x[b]
    }
  }
  if(!(gram.determinant()>0))throw Error('Insufficient registration points')
  const frame=cross.multiply(gram.invert())
  if(!(frame.determinant()>0))throw Error('Invalid fitted orientation')
  const target=frame.transpose().elements
  const next=fit.slice(),bits=new Uint32Array(next.buffer)
  for(const [i,v] of fit.entries()){
    if(v&&Math.fround(target[i])!==v)bits[i]+=Math.sign(target[i]-v)*Math.sign(v)
  }
  // Tooth spacing uses the sign of the registered rest X. A sample on
  // the midline can cross it after just one Float32 step, reversing the
  // artist's offset. Fit the previous signed distance of the crossing
  // sample along the least disruptive axis. Check all the other crowns
  // too, since translating the entire row can just move the problem.
  if(toothUV){
    const x=(m,k)=>m[0]*native[k]+m[1]*native[k+1]+m[2]*native[k+2]+m[3]
    function crossing(){
      for(let i=0;i<toothUV.length/2;i++){
        if(toothUV[2*i+1]<.615)continue
        const k=3*(mask.length+i)
        if(Math.sign(x(fit,k))!==Math.sign(x(next,k)))return k
      }
      return -1
    }
    const k=crossing()
    if(k>=0){
      const correction=x(fit,k)-x(next,k)
      let cost=Infinity,best=fit.subarray(0,4)
      for(let axis=0;axis<4;axis++){
        const gain=axis===3?1:native[k+axis],prior=next[axis]
        if(!gain)continue
        next[axis]+=correction/gain
        let span=1
        if(axis<3)for(let i=axis;i<native.length;i+=3)span=Math.max(span,Math.abs(native[i]))
        const shift=span*Math.abs(next[axis]-prior)
        if(shift<cost&&shift<=1e-6&&crossing()<0){
          cost=shift
          best=next.slice(0,4)
        }
        next[axis]=prior
      }
      next.set(best)
    }
  }
  if(!next.every(Number.isFinite)||!(new Matrix4().set(...next,0,0,0,1).determinant()>0))
    throw Error('Invalid calibrated orientation')
  return next
}

// The dense scalar field drives both skin detail lookup and its feathered
// boundary. Fit mixed responses toward the mean of the connected surface.
export function reliefField({reliefIds:ids,reliefMask:gains,reliefIndex:col,reliefRow:row,mask}){
  const n=mask.length,field=new Float32Array(n)
  if(ids.length!==gains.length||!ids.length||row.length!==n+1||row[0]!==0||row[n]!==col.length)
    throw Error('Invalid skin relief dimensions')
  for(const [i,v] of ids.entries()){
    if(!Number.isSafeInteger(v)||v<0||v>=n||(i&&v<=ids[i-1])||!(gains[i]>0&&gains[i]<=1))
      throw Error('Invalid skin relief row')
    field[v]=gains[i]
  }
  const out=field.slice(),bits=new Uint32Array(out.buffer)
  for(const v of ids){
    if(field[v]===1)continue
    let sum=0
    for(let j=row[v];j<row[v+1];j++)sum+=field[col[j]]
    const count=row[v+1]-row[v]
    if(!count)continue
    if(count<0||!Number.isFinite(sum))throw Error('Invalid relief neighborhood')
    bits[v]+=Math.sign(sum/count-field[v])
    // Keep the fitted sub-byte residual when the proposed step would
    // collapse it onto an exact 8-bit paint level, including a hard stop.
    if(out[v]===Math.fround(Math.round(255*out[v])/255))out[v]=field[v]
  }
  return out
}

export function installFacialSupport({body,head,assets}){
  const spec=JSON.parse(assets.get('model.json')),{detail}=spec,fit=spec.portrait.fit
  if(fit.neckTransition?.version!==1||detail.skinField||fit.transform.length!==head.fit.length||
     !fit.transform.every((v,i)=>Math.fround(v)===head.fit[i]))throw Error('Expected current Petite facial support')
  const src=assets.get('detail.student')
  const active=readArray(src,detail.active),response=readArray(src,detail.response)
  if(active.length!==head.reliefIds.length||response.length!==active.length||
     !active.every((v,i)=>v===head.reliefIds[i]&&response[i]===head.reliefMask[i]))
    throw Error('Stale detail field')
  const field=reliefField(head),transform=registerFace(head,body)
  const blocks=[],info={}
  let offset=0
  function put(name,type,values){
    info[name]=[type,offset,values.length]
    const pad=(8-values.byteLength%8)%8
    blocks.push(Buffer.from(values.buffer,values.byteOffset,values.byteLength),Buffer.alloc(pad))
    offset+=values.byteLength+pad
  }
  put('skinField','f4',field)
  for(const name of ['skinMean','skinAxes','skinInputs','lashMean','lashAxes','lashInputs']){
    put(name,detail[name][0],readArray(src,detail[name]))
  }
  fit.transform=Array.from(transform)
  if(spec.face?.collar)spec.face.collar=registerCollar(spec.face,body,head)
  spec.detail=info
  assets.set('detail.student',Buffer.concat(blocks))
  assets.set('model.json',Buffer.from(JSON.stringify(spec)))
  return {transform:transform.filter((x,i)=>x!==head.fit[i]).length,collar:spec.face?.collar?.length??0,rows:active.length,
    changed:active.filter((v,i)=>response[i]!==field[v]).length}
}
