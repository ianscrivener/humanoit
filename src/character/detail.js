import {readArray} from './arrays.js'
import {reliefBand} from './relief-band.js'

export function detailPredictor(mean,axes,inputs){
  const n=mean.length,rank=axes.length/n,count=inputs.length/rank
  if(!Number.isSafeInteger(rank)||rank<=0||!Number.isSafeInteger(count)||count<=0||
     !mean.every(Number.isFinite)||!inputs.every(Number.isFinite))throw Error('Invalid detail model')
  function evaluate(index){
    if(!Number.isInteger(index)||index<0||index>=count)throw Error('Unknown detail option')
    const out=Float64Array.from(mean)
    for(let k=0;k<rank;k++){
      const gain=inputs[index*rank+k]
      for(let j=0,t=k*n;j<n;j++)out[j]+=gain*axes[t+j]
    }
    return Float32Array.from(out)
  }
  return {evaluate,count}
}

export function attachDetail(head,body,info,bytes){
  const get=name=>readArray(bytes,info[name])
  const model=id=>detailPredictor(get(id+'Mean'),get(id+'Axes'),get(id+'Inputs'))
  const skin=model('skin')
  const size=head.mask.length
  const adjacent=Array.from({length:size},()=>new Set())
  const q=body.quads
  for(let i=0;i<body.headEnd/6*4;i+=4)for(let j=0;j<4;j++){
    const a=q[i+j],b=q[i+(j+1)%4]
    adjacent[a].add(b)
    adjacent[b].add(a)
  }
  if(info.skinField!==undefined){
    if('active' in info||'response' in info)throw Error('Conflicting relief support')
    Object.assign(head,reliefBand(skin,get('skinField'),adjacent,body.originMesh,get('skinMean').length))
  }else{
    const ids=get('active'),gains=get('response')
    if(ids.length!==gains.length||ids.some(i=>i>=size)||get('skinMean').length!==ids.length*3||
       !gains.every(Number.isFinite))throw Error('Detail dimensions do not match character')
    Object.assign(head,{reliefModel:skin,reliefIds:ids,reliefMask:gains})
  }
  const row=new Uint32Array(size+1)
  for(let i=0;i<size;i++)row[i+1]=row[i]+adjacent[i].size
  const col=new Uint16Array(row[size])
  for(let i=0;i<size;i++)col.set([...adjacent[i]].sort((a,b)=>a-b),row[i])
  Object.assign(head,{reliefCount:skin.count,reliefIndex:col,reliefRow:row})
  const n=head.assetLashes.length
  if(head.lashFans?.ordered){
    if('lashMean' in info||'lashAxes' in info||'lashInputs' in info||!info.lashReach||!info.lashCodes)
      throw Error('Conflicting lash support')
    const codes=get('lashCodes'),reach=get('lashReach')
    if(!(codes instanceof Int16Array)||!(reach instanceof Float32Array)||!reach.length||
       !reach.every(x=>x>0&&Number.isFinite(x))||codes.length!==reach.length*n||
       info.lashCodes[1]!==info.lashReach[1]+reach.byteLength||3*head.strips.length!==n)
      throw Error('Invalid lash variants')
    // The packed coefficients follow the lid from nose to temple. Undo the
    // signed square root and scatter once to the rig's fixed vertex addresses.
    const variant=new Float32Array(codes.length)
    let i=0
    for(let row=0;row<reach.length;row++){
      let peak=0
      for(const id of head.strips)for(let k=0;k<3;k++){
        const value=codes[i++]/32767
        peak=Math.max(peak,Math.abs(value))
        variant[n*row+3*id+k]=value*Math.abs(value)
      }
      if(peak!==1)throw Error('Invalid lash variants')
    }
    Object.assign(head,{lashModes:variant,lashModesScale:reach})
  }else{
    if('lashReach' in info||'lashCodes' in info||get('lashMean').length!==n)
      throw Error('Detail dimensions do not match character')
    const lash=model('lash'),variant=new Float32Array(lash.count*n)
    for(let i=0;i<lash.count;i++)variant.set(lash.evaluate(i),i*n)
    Object.assign(head,{lashModes:variant,lashModesScale:new Float32Array(lash.count).fill(1)})
  }
}
