import {facePlacement,slot} from '../app/reference-data.js'

export async function fitPhotos({ctx,state,nodeId,imageUrl,signal,onProgress,onBodySolved,refitOnCopy=false,checkCopy}){
  const face=nodeId==='head'
  if(typeof refitOnCopy!=='boolean'||face&&refitOnCopy)throw Error('Only Body accepts refitOnCopy:true.')
  if(refitOnCopy&&!checkCopy)throw Error('Poll Body and verify the saved working copy before refitting.')
  checkCopy?.()
  const {previews}=state.nodes
  if(!['body','head'].includes(nodeId)||!state.started||state.paused||
    !['working','ready','error'].includes(state.nodes[nodeId].status)||
    !['done','approved'].includes(previews.status))throw Error('Finish the previews and resume fitting first.')
  const {s,origin}=ctx
  if(s.engine!=='epic'||s.rig||!face&&ctx.fixed)throw Error('Open an editable, unrigged character project.')
  if(!face&&ctx.supports?.size)throw Error('Release hand and foot support locks before fitting Body.')
  const busy=()=>ctx.pending||ctx.motion.active||ctx.motion.dynamic||ctx.motion.baking||ctx.motion.loading
  if(ctx.loading||busy())throw Error('Stop motion and finish the current edit before fitting.')
  const baseline=JSON.stringify(s)
  function guard(){
    signal.throwIfAborted()
    if(ctx.s!==s||ctx.origin!==origin||busy()||!face&&(ctx.fixed||ctx.supports?.size))
      throw Error('The character changed. Check the current project before fitting again.')
  }
  guard()
  const angles=face?['Front','Left']:['Front','Side','Back']
  const ids=angles.map(angle=>previews.outputs[(face?'face-':'body-')+(angle==='Left'?'side':angle.toLowerCase())])
  if(new Set(ids).size!==ids.length||ids.some(id=>!id||!Object.hasOwn(state.images,id)))
    throw Error('Supply a separate fitting image for every view.')
  const urls=ids.map(imageUrl)
  if(urls.some(url=>!url?.startsWith('blob:')))throw Error('These previews are unavailable. Check the generated views.')
  const {autoAlign}=await import('../app/auto-align/index.js')
  const pairs=await Promise.all(angles.map(async(angle,index)=>{
    const image=new Image()
    image.src=urls[index]
    await image.decode().catch(()=>{throw Error('Cannot open the '+angle.toLowerCase()+' preview.')})
    const item=face?facePlacement():{height:ctx.stage.figure.geometry.boundingBox.max.y,x:0,y:0,flip:false}
    const layer=document.createElement('div')
    layer.append(image)
    return {angle,key:slot(angle,face),item:()=>item,layer}
  }))
  function unchanged(){
    guard()
    checkCopy?.()
    if(ctx.loading||JSON.stringify(s)!==baseline)throw Error('The project changed during fitting. Inspect it before retrying.')
  }
  unchanged()
  let last=0
  const result=await autoAlign(ctx,pairs,face,face?'face':'body',undefined,{
    temporaryPhotos:true,refitOnCopy,
    // The editor task owns the live rig during the iterative solve.
    guard,beforeCommit:unchanged,
    async onProgress(text){
      if(last&&performance.now()-last<900)return
      last=performance.now()
      await onProgress?.(text)
    }
  })
  signal.throwIfAborted()
  if(!result?.message)throw Error('Auto Align could not finish. Check the reference images and the editor warnings.')
  if(!face)onBodySolved?.({applied:!!result.applied})
  return result.message.slice(0,500)
}
