import {HEAD,JOINTS} from './archive.js'

const clamp=(n,a,b)=>Math.max(a,Math.min(b,n))

// Remove displacement shared with the neighbourhood. Only sample other
// active vertices, so the edge of a sparse mask cannot create a ridge.
// The native frame is in centimetres. Soft clipping keeps relief shallow
// even where smoothing crosses a sharp crease or a lip margin.
function shallowField(db,offsets){
  const {reliefIds:ids,reliefRow:row,reliefIndex:col,reliefFade:fade}=db
  const index=new Int32Array(HEAD).fill(-1)
  for(let i=0;i<ids.length;i++)index[ids[i]]=3*i
  const out=new Float32Array(offsets.length)
  for(let i=0;i<ids.length;i++){
    const v=ids[i],k=3*i
    let x=0,y=0,z=0,n=0
    for(let j=row[v];j<row[v+1];j++){
      const p=index[col[j]]
      if(p<0)continue
      const weight=fade?.[p/3]??1
      x+=weight*offsets[p];y+=weight*offsets[p+1];z+=weight*offsets[p+2];n+=weight
    }
    if(!n)continue
    x=offsets[k]-x/n;y=offsets[k+1]-y/n;z=offsets[k+2]-z/n
    const ratio=Math.hypot(x,y,z)/.035
    const w=ratio?Math.tanh(ratio)/ratio:0
    out[k]=x*w;out[k+1]=y*w;out[k+2]=z*w
  }
  return out
}

// The mesh smoother retains boundary rows, considers only original
// quad edges and interpolates with delta_mush after the final iteration.
export function createRelief(db){
  const a=new Float32Array(HEAD*3),b=new Float32Array(HEAD*3)
  const {reliefIds:ids,reliefBase:base,reliefVariants:modes,reliefUnit:unit,reliefMask:mask,reliefIndex:col,reliefRow:row}=db
  function smooth(x,y){
    for(let i=0,k=0;i<HEAD;i++,k+=3){
      const end=row[i+1],weight=1/(end-row[i]+.44)
      let px=.44*x[k],py=.44*x[k+1],pz=.44*x[k+2]
      for(let j=row[i];j<end;j++){
        const id=3*col[j]
        px+=x[id];py+=x[id+1];pz+=x[id+2]
      }
      y[k]=px*weight;y[k+1]=py*weight;y[k+2]=pz*weight
    }
  }
  let previous,passes,result,choice,field,fine,fineVariant
  return function apply(delta,settings){
    const variant=Math.round(+settings.hfVariant||0)-1
    const strength=clamp(+(settings.hfStrength??1),0,2)
    if(!ids?.length||mask?.length!==ids.length||row?.length!==HEAD+1||!col||
      !strength||variant<0||!(variant<db.reliefCount))return delta
    const size=ids.length*3
    if(!db.reliefModel&&(!modes||modes.length<size*(variant+1)||base?.length!==size||unit?.length!==size))return delta
    const src=JOINTS*3
    const iterations=clamp(Math.round(+(settings.hfIterations??10)),0,30)
    if(previous!==delta||passes!==iterations){
      for(let k=0;k<a.length;k++)a[k]=db.mean[src+k]+delta[src+k]
      let x=a,y=b
      for(let j=0;j<iterations;j++){
        smooth(x,y)
        const old=x;x=y;y=old
      }
      result=x
      fine=null
      previous=delta
      passes=iterations
    }
    const x=result
    const local=settings.hfRegions
    let factors
    if(local&&Object.keys(local).length){
      factors=new Float32Array(HEAD)
      for(const patch of db.patches){
        const w=clamp(+(local[patch.id]??1),0,2)
        for(let i=0;i<patch.ids.length;i++){
          const id=patch.ids[i]-JOINTS
          if(id>=0&&id<HEAD)factors[id]+=w*patch.weights[i]
        }
      }
    }
    if(db.reliefModel&&choice!==variant){
      const sample=db.reliefModel.evaluate(variant)
      if(sample?.length!==size||!sample.every(Number.isFinite))return delta
      field=sample
      choice=variant
    }
    const off=variant*size
    const shallow=settings.hfFine===true
    function displacement(k,t,j){
      const i=src+k
      const detail=field?field[t]:base[t]+unit[t]*(modes[off+t]-128)
      return (x[k]-db.mean[i]-delta[i])*mask[j]+detail
    }
    if(shallow&&(!fine||fineVariant!==variant)){
      const offsets=new Float32Array(size)
      for(let j=0;j<ids.length;j++)for(let axis=0;axis<3;axis++){
        const t=3*j+axis
        offsets[t]=displacement(3*ids[j]+axis,t,j)
      }
      fine=shallowField(db,offsets)
      fineVariant=variant
    }
    const out=delta.slice()
    for(let j=0;j<ids.length;j++){
      const v=ids[j],w=strength*(factors?factors[v]:1),fade=db.reliefFade?.[j]??1
      for(let axis=0;axis<3;axis++){
        const k=3*v+axis,t=3*j+axis,i=src+k
        out[i]+=fade*(shallow?Math.min(1,w)*fine[t]:w*displacement(k,t,j))
      }
    }
    return out
  }
}
