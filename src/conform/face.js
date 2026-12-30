import {attachPack} from '../platform/pack-reader.js'
import {alignParts} from './alignment.js'
import {writeDNA} from '../epic/package-writer.js'
import {readIdentity} from '../epic/identity-files.js'
import {hash} from '../dna/state.js'

function solve(parts){
  if(typeof window==='undefined'||typeof Worker!=='function')return import('./face-solve.js').then(m=>m.solveFace(parts))
  return new Promise((resolve,reject)=>{
    const worker=attachPack(new Worker(new URL('./face-worker.js',import.meta.url),{type:'module',name:'Creator face fit'}))
    worker.onmessage=({data})=>{
      worker.terminate()
      if(data.error)reject(Error(data.error))
      else resolve(data.value)
    }
    worker.onerror=e=>{
      worker.terminate()
      reject(Error(e.message||'The face fitting worker stopped.'))
    }
    const base=new URL(import.meta.env?.BASE_URL||'./',document.baseURI).href
    worker.postMessage({base,parts})
  })
}
const names=['head','teeth','eyeLeft','eyeRight']
export async function conformFace(b,settings,input,options={}){
  const current=b.head.neutral(settings)
  const base=input.head?b.head.neutral():current
  const {parts,transforms}=await alignParts(input,base,options)
  const snapshot={}
  let templateFit,predictedTeeth,diagnostics={}
  if(input.head){
    const {delta,patches}=await solve(parts)
    templateFit=patches
    for(const id of ['joints',...names]){
      const predicted=base[id].map((x,i)=>x+delta[id][i])
      snapshot[id]=parts[id]??predicted
      if(id==='teeth'&&parts.teeth)predictedTeeth=predicted
      if(parts[id]){
        let sum=0,max=0
        for(let i=0;i<predicted.length;i+=3){
          const x=predicted[i]-parts[id][i],y=predicted[i+1]-parts[id][i+1],z=predicted[i+2]-parts[id][i+2]
          const d=x*x+y*y+z*z
          sum+=d;max=Math.max(max,d)
        }
        diagnostics[id]={rmsMm:10*Math.sqrt(sum*3/predicted.length),maxMm:10*Math.sqrt(max)}
      }
    }
  }else{
    // Standalone eye or teeth replacements must never pull the head toward
    // a second solve. Retain every untouched mesh and the current bind pose.
    for(const id of ['joints',...names,'eyelashes'])snapshot[id]=parts[id]??current[id]
    templateFit=settings.templateFit
  }
  return {snapshot,templateFit,transforms,diagnostics,predictedTeeth}
}
export async function bakeFace(b,fit,name){
  if(import.meta.env?.HUMANOIT_PROFILE_ONLY){
    const {writeScanFace}=await import('../state/scan-face.js')
    const bytes=writeScanFace(fit.snapshot,!!b.head.migrateDental,!!b.head.migrateEye),format='humanoit-face-fit'
    const {head}=await readIdentity(b,'face',bytes,{format,name})
    if(fit.templateFit)head.templateFit=fit.templateFit
    return {head,bytes,name,format}
  }
  // Reuse the native DNA writer and import validator. The only persisted
  // mesh attachment is the validated DNA. A project stores region variables
  // separately so detail can be attenuated or blended after reopening.
  const ids=['head','teeth','eyeLeft','eyeRight','joints','eyelashes']
  const p=Float32Array.from(ids.filter(k=>fit.snapshot[k]).flatMap(k=>Array.from(fit.snapshot[k])))
  const digest=await hash(p)
  if(!digest)throw Error('Use HTTPS or localhost to register a facial identity.')
  const key=b.head.registerNeutral('dna:'+digest,fit.snapshot)
  const bytes=await writeDNA(b,'face',null,{name,head:{preset:key}},{includeMetadata:false})
  const result=await readIdentity(b,'face',bytes)
  const head={...result.head}
  if(fit.templateFit)head.templateFit=fit.templateFit
  return {head,bytes,name}
}
