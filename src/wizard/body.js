import {pinned} from '../app/fit-targets.js'

const portrait=name=>['neck_01','neck_02','head'].includes(name)
const poseKeys=['angles','translations','poseOffsets']
const extras=['poseGround','fittedArms','footContact','keepRootHeight']
// Stances a new project can start with. An untouched default is not an
// artist's stance. Any joint edit, offset or strength change still is.
const defaultStances=['t','relaxed','asianReference','asianFitted',undefined]
// Height, fat, sex and muscle describe the whole body. They stay fixed
// in a fit without holding any single contour.
const globalPins=['body.0','body.27','body.28','body.29']

export function bodyInputs(s){
  const pins=Object.keys(s.targets??{}).filter(id=>pinned(s,id)).map(id=>'body.'+id)
  const offsets=poseKeys.flatMap(key=>Object.keys(s[key]??{}).map(name=>key+'.'+name))
  if(s.poseOffsets&&!Object.keys(s.poseOffsets).length)offsets.push('poseOffsets')
  for(const key of extras)if(s[key]!=null)offsets.push(key)
  if((s.amount??100)!==100)offsets.push('amount')
  if(!defaultStances.includes(s.pose))offsets.push('pose')
  return {pins,offsets,pose:s.pose??'unknown',amount:s.amount??100,
    keepPose:offsets.some(path=>!path.startsWith('angles.')||!portrait(path.slice(7)))}
}

export function bodyViews(nodes){
  return ['body-front','body-side','body-back'].map(slot=>nodes.previews?.outputs?.[slot])
}

// The preview is a photograph of whatever was open. Only the solver can
// report whether an edit was applied. Neither proves the active file matches.
function bodyStep(ctx,node,inputs,solve){
  if(node.job)return {label:'Body job running',action:'Poll until the job clears before editing.'}
  const rejected=node.decision==='rejected'
  const draft=node.outputs?.['fit-preview']
  const action=[]
  if(rejected)action.push('Read the latest rejection and address the named differences before resubmitting.')
  if(node.status==='error')action.push('Check the latest error before retrying.')
  if(!solve)action.push('No Body photo solve recorded for these previews.')
  else action.push('Latest fitPhotos at revision '+solve.revision+(solve.applied?' applied an edit.':' made no change.'),solve.summary)
  if(draft){
    if(solve?.applied&&!(node.bodyPreviewRevision>solve.revision))
      action.push('The saved fit-preview may predate the edit. Capture the current candidate.')
    else action.push('A fit-preview only captures the visible body. Recapturing does not change geometry.')
  }
  let label
  if(ctx.supports?.size){
    label='Support locks active'
    action.push('Ask the artist to release hand and foot support locks before fitting.')
  }else if(ctx.s.engine!=='epic'||ctx.fixed||ctx.s.rig){
    label='Body locked'
    action.push('Open an editable, unrigged working copy.')
  }else{
    const constrained=inputs.keepPose||inputs.pins.some(id=>!globalPins.includes(id))
    label=rejected?'Revise Body':!solve?'Fit Body':solve.applied?'Verify Body fit':'Investigate unchanged Body'
    if(constrained){
      if(inputs.keepPose&&inputs.pose!=='t')action.push('Draft uses a neutral T without these joint corrections. Fit and save a full T on your working copy before review.')
      action.push('Inspect fitInputs. Default fitPhotos keeps artist pins and custom stance.',
        'Only with permission on a verified saved copy, refitOnCopy:true with fitInputs.editToken and expectedFile can release pins and resets body pose offsets. Preserve the original first.')
      if(!inputs.editToken)action.push('For that optional reset, enable project files, open the saved copy and poll again.')
    }
    if(!solve)action.push('Verify the active working copy. Run fitPhotos for Body or fit manually against the approved front, side and back.')
    else action.push('Verify the active file and geometry against the approved front, side and back. Check residuals and correct remaining differences manually or refit.')
    action.push('Check stance, widths and arm height using humanoit://body and paired pose.upperarm_l.y controls. Inspect humanoit://hands and humanoit://feet.',
      'Save edits, publish fit-preview with capture:{} and inspect it before review.')
  }
  return {label,action:action.join(' ')}
}

export function bodyHints(ctx,nodes,files){
  const node=nodes.body
  if(!node)return
  const views=bodyViews(nodes)
  const solve=node.bodySolve
  if(solve&&!views.every((id,i)=>id&&id===solve.views?.[i])){
    nodes.body={...node}
    delete nodes.body.bodySolve
  }
  if(!ctx.s||!['ready','working','error'].includes(node.status))return
  const fitInputs=bodyInputs(ctx.s)
  if(files&&ctx.origin?.version&&ctx.origin.file?.endsWith('.humanoit'))
    Object.assign(fitInputs,{editToken:bodyEdit(ctx),expectedFile:ctx.origin.file})
  nodes.body={...nodes.body,fitInputs,nextStep:bodyStep(ctx,node,fitInputs,nodes.body.bodySolve)}
}

// Only prepare the detached editor snapshot. Never reset the live project
// before landmarks, solve, cancellation and stale-state checks finish.
export function bodyCandidate(state,reset){
  const {pins,keepPose}=bodyInputs(state)
  if(keepPose&&!reset)return {poseChanged:false,released:0}
  const poseChanged=state.pose!=='t'||keepPose
  state.pose='t'
  state.amount=100
  let pinnedState
  if(reset){
    state.angles=Object.fromEntries(Object.entries(state.angles??{}).filter(([name])=>portrait(name)))
    state.translations={}
    state.poseOffsets=null
    for(const key of extras)delete state[key]
    if(pins.length)pinnedState={...state,targets:{...state.targets},fitTargets:{...state.fitTargets}}
    for(const pin of pins){
      const id=pin.slice(5)
      delete state.targets[id]
      if(state.fitTargets)delete state.fitTargets[id]
    }
    if(pins.length)state.solved=null
  }
  return {poseChanged,pinnedState,released:reset?pins.length:0}
}

export function applyStance(s,state){
  for(const key of ['pose','amount',...poseKeys,...extras]){
    if(Object.hasOwn(state,key))s[key]=state[key]
    else delete s[key]
  }
}

// Kept in this editor only. A wizard revision alone cannot distinguish
// tabs, a Save As or local changes to pins, pose and undo history.
const edits=new WeakMap()
export function bodyEdit(ctx){
  const {s,origin}=ctx,undo=ctx.undo?.at(-1)
  const signature=JSON.stringify([origin?.file,origin?.folderId,origin?.version,ctx.supports?.size,ctx.fixed,!!s.rig,
    s.engine,s.targets,s.fitTargets,s.pose,s.amount,...poseKeys.map(k=>s[k]),...extras.map(k=>s[k])])
  const old=edits.get(ctx)
  if(old?.project.deref()===s&&old.origin===origin&&old.undo?.deref()===undo&&old.signature===signature)return old.token
  const token=crypto.randomUUID()
  edits.set(ctx,{project:new WeakRef(s),origin,undo:undo&&new WeakRef(undo),signature,token})
  return token
}

export function checkBodyCopy(ctx,{nodeId,editToken,expectedFile},files,store){
  if(!files||!store||store.connected===false||ctx.origin?.folderId!==store.id)
    throw Error('Connect and authorize project files before refitting a copy.')
  if(nodeId!=='body'||!ctx.s||!ctx.origin?.version||!expectedFile?.endsWith('.humanoit')||
    expectedFile!==ctx.origin.file||editToken!==bodyEdit(ctx))
    throw Error('Working copy or body edits changed. Poll Body again and verify the saved copy before refitting.')
}
