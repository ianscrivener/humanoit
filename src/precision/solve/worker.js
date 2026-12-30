import {readGLB,readOBJ} from '../../conform/geometry.js'
import {readEpic} from '../../epic/archive.js'
import {headOffset,inHeadFrame,centerSkull,prepare,register,targetSurface} from './surface.js'
import {fitSurface} from './fit.js'
import {reviewHeadFit} from './head-review.js'
import {vaultSamples} from './head-detail.js'
import {headOrbit} from './head-orbit.js'
import {scanGrid} from './head-volume.js'
import {overview} from './overview.js'
import {fingerprint} from '../../state/source.js'

let g,sha256
const say=message=>postMessage({message})
onmessage=async({data:{file,base,points,doc,turn,direct,fitBite,review,verify,frozen,dense,wearer}})=>{
  try{
    if(base)globalThis.conformRoot=base
    if(file){
      say('Reading triangles…')
      const bytes=new Uint8Array(await file.arrayBuffer())
      sha256=globalThis.crypto?.subtle?await fingerprint(bytes):undefined
      g=prepare(bytes[0]===103?readGLB(bytes,{scan:true}):readOBJ(bytes))
    }
    if(!points&&!frozen&&!dense){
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
    if(fidelity&&!verify&&!dense)doc.head={...doc.head,hfVariant:0}
    const pose=wearer?(await import('./dense-wearer.js')).densePose({
      data,rig:head,head:doc.head,restPositions:positions,wearer,offset
    }):settings=>inHeadFrame(head.apply({positions},fidelity?{...settings,faceFidelity:true}:settings).positions,offset)
    if(dense?.view){
      const {denseMask,denseMaskView}=await import('./dense-mask.js')
      const {denseMaskOptions}=await import('./dense-options.js')
      const input={data,rig:head,positions:pose(doc.head).slice(),head:{...doc.head,expression:{},rawExpression:{}}}
      const mask=denseMask({...input,...denseMaskOptions(head,doc.head,dense.options)})
      const {rgba,mmPerPixel}=denseMaskView({...input,mask,view:dense.view})
      const eligible=mask.reduce((n,x)=>n+(x>0),0),feathered=mask.reduce((n,x)=>n+(x>0&&x<1),0)
      postMessage({mask:{eligible,feathered,mmPerPixel},rgba},[rgba.buffer])
      return
    }
    if(dense&&!points&&!frozen){
      const {reviewDense}=await import('./dense-review.js')
      const {head:result,report,review:checks,accepted}=reviewDense({
        data,pose,head:doc.head,rig:head,fidelity,restPositions:positions
      },dense.options,say)
      postMessage({dense:{head:result,report,review:checks,accepted}})
      return
    }
    // Registration is read-only. Keep the decoded mesh available for a
    // corrected mark. Once targetSurface runs the original is consumed.
    const current=pose(doc.head)
    let registration
    try{
      registration=frozen??{...await register(g,current,points),offset}
      if(dense?.frame){
        const {verifyDenseFrame}=await import('./dense-registration.js')
        registration=verifyDenseFrame(dense.frame,{sha256,turn:dense.turn,offset},registration,current)
      }
    }
    catch(error){postMessage({markError:error.message});return}
    // A standalone check must use the same frame as the fit it measures.
    if(!frozen&&!dense&&(verify||review?.intensive))registration=centerSkull(g,current,registration)
    say('Indexing the aligned face…')
    if(verify){
      const bvh=targetSurface(g,registration,true)
      const {orbit,tiles}=headOrbit(data,bvh,current,null,say)
      postMessage({orbit,tiles,registration,rms:registration.rms},tiles.map(t=>t.buffer))
      return
    }
    const grid=review?.intensive||dense?scanGrid(g,registration):null
    const bvh=targetSurface(g,registration,!!grid)
    const args={data,pose,head:doc.head,bvh,fitBite,rig:head,grid,landmarks:registration.landmarks}
    if(dense){
      const {reviewDense}=await import('./dense-review.js')
      const {head:result,report,review:checks,accepted,candidate}=reviewDense({...args,fidelity,restPositions:positions},dense.options,say)
      const baseline=pose(doc.head).slice()
      const {orbit,tiles}=headOrbit(data,bvh,pose(candidate),baseline,say)
      postMessage({dense:{head:result,report,review:checks,accepted},orbit,tiles,registration,rms:registration.rms},tiles.map(t=>t.buffer))
      return
    }
    const fit=fitSurface({...args,skull:grid?vaultSamples(data):[],onStep:entry=>postMessage({entry})})
    const result=review?reviewHeadFit(args,fit,review,say):fit
    if(grid){
      const base=pose(doc.head).slice()
      const {orbit,tiles}=headOrbit(data,bvh,pose(result.head),base,say)
      postMessage({fit:result,orbit,tiles,registration,rms:registration.rms},tiles.map(t=>t.buffer))
    }else postMessage({fit:result,rms:registration.rms})
  }catch(e){postMessage({error:e.message})}
}
