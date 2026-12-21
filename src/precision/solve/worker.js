import {readGLB,readOBJ} from '../../conform/geometry.js'
import {readEpic} from '../../epic/archive.js'
import {headOffset,inHeadFrame,prepare,register,targetSurface} from './surface.js'
import {fitSurface} from './fit.js'
import {reviewHeadFit} from './head-review.js'
import {headOrbit} from './head-orbit.js'
import {scanGrid} from './head-volume.js'
import {overview} from './overview.js'
import {fingerprint} from '../../state/source.js'

let g,sha256
const say=message=>postMessage({message})
onmessage=async({data:{file,base,points,doc,turn,direct,fitBite,review,verify,frozen}})=>{
  try{
    if(file){
      globalThis.conformRoot=base
      say('Reading triangles…')
      const bytes=new Uint8Array(await file.arrayBuffer())
      sha256=globalThis.crypto?.subtle?await fingerprint(bytes):undefined
      g=prepare(bytes[0]===103?readGLB(bytes,{scan:true}):readOBJ(bytes))
    }
    if(!points&&!frozen){
      if(turn){g=prepare({positions:g.attributes.position.array,triangles:g.index.array},turn)}
      const rgba=overview(g)
      postMessage({rgba,sha256},[rgba.buffer])
      return
    }
    say('Loading the face rig…')
    // The scan preview works before character packages are installed.
    const [{loadHead},{previewBody}]=await Promise.all([
      import('../../head/index.js'),import('../preview-body.js')
    ])
    const data=await readEpic()
    const head=await loadHead(data)
    if(!head.hasIdentity(doc.head.preset))throw Error('Select a built-in identity before fitting.')
    if(direct)await head.enableCreator()
    const positions=doc.restPositions??(doc.previewBody==='asian'?await previewBody(data):data.anchor)
    const offset=frozen?.offset??headOffset(positions,data.anchor)
    const fidelity=doc.look?.faceFidelity===true
    // Measurements must include the current relief. A new fit starts clean.
    if(fidelity&&!verify)doc.head={...doc.head,hfVariant:0}
    const pose=settings=>inHeadFrame(head.apply({positions},fidelity?{...settings,faceFidelity:true}:settings).positions,offset)
    // Registration is read-only. Keep the decoded mesh available for a
    // corrected mark. Once targetSurface runs the original is consumed.
    const current=pose(doc.head)
    let registration
    try{registration=frozen??{...await register(g,current,points),offset}}
    catch(error){postMessage({markError:error.message});return}
    say('Indexing the aligned face…')
    if(verify){
      const bvh=targetSurface(g,registration,true)
      const {orbit,tiles}=headOrbit(data,bvh,current,null,say)
      postMessage({orbit,tiles,registration,rms:registration.rms},tiles.map(t=>t.buffer))
      return
    }
    const grid=review?.intensive?scanGrid(g,registration):null
    const bvh=targetSurface(g,registration,!!grid)
    const args={data,pose,head:doc.head,bvh,fitBite,rig:head,grid}
    const fit=fitSurface({...args,onStep:entry=>postMessage({entry})})
    const result=review?reviewHeadFit(args,fit,review,say):fit
    if(grid){
      const base=pose(doc.head).slice()
      const {orbit,tiles}=headOrbit(data,bvh,pose(result.head),base,say)
      postMessage({fit:result,orbit,tiles,registration,rms:registration.rms},tiles.map(t=>t.buffer))
    }else postMessage({fit:result,rms:registration.rms})
  }catch(e){postMessage({error:e.message})}
}
