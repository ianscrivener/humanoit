import {clips as catalog,loadClip} from './clip.js'
export const sequenceCatalog=catalog
export const templateIds=Object.keys(catalog)
export const playRate={min:.05,max:10,default:1}
const asset=(row,kind,custom)=>custom?.get(row)?.[kind]??catalog[row]?.[kind]
export function sequenceInfo(bodyId,faceId,custom){
  const body=asset(bodyId,'body',custom),face=asset(faceId,'face',custom)
  const main=body||face
  if(!main)return null
  const {frames,fps}=main
  return {body,face,frames,fps,length:main.length??(frames-1)/fps}
}
// Use the body when it exists, then
// the face. Sample both in seconds, without stretching one to fit the other.
export async function sequencePair(bodyId,faceId,custom,get=loadClip){
  const info=sequenceInfo(bodyId,faceId,custom)
  if(!info)throw Error('Select a body or face sequence.')
  const read=id=>custom?.get(id)?.clip??get(id)
  const bodyJob=info.body&&read(bodyId)
  const [body,face]=await Promise.all([bodyJob,info.face&&(faceId===bodyId&&bodyJob?bodyJob:read(faceId))])
  function sampler(options){
    const readBody=body?.sampler({...options,independent:true})
    const readFace=body&&body===face?readBody:face?.sampler({...options,independent:true})
    const zero=new Float32Array(263)
    const result={}
    return seconds=>{
      if(!Number.isFinite(seconds))throw Error('Invalid preview time.')
      const t=Math.max(0,Math.min(info.length,seconds))
      const a=readBody?.(t)
      const b=readFace===readBody?a:readFace?.(t)
      result.raw=b?.raw??zero
      result.rotations=a?.rotations
      result.translations=a?.translations
      result.scales=a?.scales
      return result
    }
  }
  return {...info,id:'creator-sequence',external:!!body?.external,bind:body?.bind,planted:body?.planted,sampler}
}
export function faceCSV(text,names,file='Face curves'){
  if(text.length>40e6)throw Error('Choose a CSV under 40 MB.')
  const rows=text.trim().replace(/^\uFEFF/,'').split(/\r?\n/)
  if(rows.length<3||rows.length>100001)throw Error('Use 2 to 100,000 samples.')
  const fields=line=>line.split(',').map(v=>v.trim().replace(/^"([^"]*)"$/,'$1'))
  const [time,...columns]=fields(rows.shift())
  if(!/^time$/i.test(time)||!columns.length)throw Error('First column must be time in seconds, followed by named facial channels.')
  const ids=columns.map(n=>names.indexOf(n.replace(/^CTRL_expressions_/i,'')))
  const bad=ids.indexOf(-1)
  if(bad>=0)throw Error('Unknown face channel '+columns[bad].slice(0,60))
  if(new Set(ids).size!==ids.length)throw Error('Each face channel can occur once.')
  const n=rows.length,w=ids.length
  const data=new Float32Array(w*n),times=new Float64Array(n)
  for(let i=0;i<n;i++){
    const row=fields(rows[i])
    if(row.length!==w+1||row.some(x=>!x.trim()||!Number.isFinite(Number(x))))throw Error('Missing or invalid sample on row '+(i+2))
    const t=times[i]=Number(row[0])
    if(i===0?t!==0:t<=times[i-1]||t>86400)throw Error('Time must start at zero and increase with each sample.')
    for(let j=0;j<w;j++){
      const value=Number(row[j+1])
      if(value<0||value>1)throw Error('Use raw facial values between 0 and 1.')
      data[w*i+j]=value
    }
  }
  const length=times[n-1],fps=(n-1)/length
  if(!Number.isFinite(fps)||fps>1000)throw Error('The average sample rate exceeds 1,000 fps.')
  const face={asset:file,length,fps,frames:n}
  return {face,clip:{face,sampler(){
    const raw=new Float32Array(263)
    return t=>{
      let low=0,high=n-1
      while(high-low>1){
        const j=(low+high)>>>1
        if(times[j]>t)high=j
        else low=j
      }
      const a=Math.max(0,Math.min(1,(t-times[low])/(times[high]-times[low])))
      for(let j=0;j<w;j++)raw[ids[j]]=data[low*w+j]*(1-a)+data[high*w+j]*a
      return {raw}
    }
  }}}
}
export function faceCSVTemplate(names){
  const lines=['time,'+names.join(',')]
  for(const [i,shape] of [{},{jawOpen:.32},{jawOpen:.1},{}].entries()){
    lines.push([i*.4,...names.map(key=>shape[key]??0)].join(','))
  }
  return lines.join('\r\n')+'\r\n'
}
