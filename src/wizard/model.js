import {apparelDecision,checkApparelEvidence,isApparel,isPiece as piece,proofSlot,restartApparel,updateApparel} from './apparel.js'
import {acceptHead,checkHeadEvidence,faceViews,recordHeadVerdict} from './head.js'

// Stable across wizards so an older uploaded guide can't masquerade as the built-in one.
export const fittingTemplateId='7e77cde2-ee69-4998-b9fc-e30656dea6bf'
export const previewSlots=Object.freeze([
  'body-front','body-side','body-back','dressed-front','dressed-side','dressed-back',
  'face-front','face-side','hair-front','hair-side'
])

export function previewsComplete(node){
  return previewSlots.every(slot=>Boolean(node.outputs[slot]))
}

const titles={
  ideation:'Ideation',previews:'Preview assets',body:'Body',head:'Head',hair:'Hair',
  clothing:'Clothing',assembly:'Final fitting',result:'Final result'
}
export const fitSources=Object.freeze({body:'body',head:'face',hair:'hair',clothing:'dressed'})
const branches=Object.keys(fitSources)
// A piece has its own decision, but uses the dressed reference pair. Only
// the four top-level branches join at Assembly.
export const captureBranchId=id=>piece(id)?'clothing':id
export const isFittingBranch=id=>branches.includes(captureBranchId(id))
export function fitReferences(nodes,id){
  if(!isFittingBranch(id)||!finished(nodes.previews))return
  const prefix=fitSources[captureBranchId(id)],{outputs}=nodes.previews
  const front=outputs[prefix+'-front'],side=outputs[prefix+'-side']
  if(front&&side)return {front,side}
}
export const isBranchReview=event=>isFittingBranch(event.nodeId)&&event.type==='progress'&&
  (event.status==='review'||event.status==='done')
const active=['ready','working','error']
const identifier=/^[a-zA-Z0-9_-]{1,80}$/
const requiresApproval=id=>['ideation','previews','result'].includes(id)
// Restored workflows may have used "done" for previews before user review
// was required. Preserve ongoing fits. New progress events cannot do this.
// Historic pieces in an already approved outfit retain their completion.
// A new "done" request for any fit goes through isBranchReview instead.
const finished=node=>node.status==='approved'||node.status==='done'&&!branches.includes(node.id)

function createNode(id,title){
  return {id,title,status:id==='ideation'?'ready':'locked',summary:'',agents:[],messages:[],outputs:{}}
}

export function createWizard(){
  const nodes=Object.fromEntries(Object.entries(titles).map(([id,title])=>[id,createNode(id,title)]))
  return {id:crypto.randomUUID(),revision:0,started:false,instructionsCopied:false,paused:false,tripo:false,allowGeneration:false,allowHair:false,nodes,images:{}}
}

function check(condition,message){
  if(!condition)throw Error(message)
}

function field(value='',limit=500){
  check(typeof value==='string'&&value.length<=limit,`Expected text up to ${limit} characters.`)
  return value.trim()
}

function roster(agents){
  check(Array.isArray(agents)&&agents.length<=32,'Expected up to 32 agents.')
  const ids=new Set()
  return agents.map(({id,name,tokens=null,summary})=>{
    check(typeof id==='string'&&identifier.test(id)&&!ids.has(id),'Expected a unique agent ID.')
    ids.add(id)
    check(tokens===null||Number.isSafeInteger(tokens)&&tokens>=0,'Invalid token count.')
    return {id,name:field(name,80)||id,tokens,summary:field(summary)}
  })
}

// Apparel pieces can work concurrently with their parent. They gate its
// completion, not its start. The four top-level branches join at assembly.
function dependencies(id){
  if(id==='ideation')return []
  if(id==='previews')return ['ideation']
  if(id==='assembly')return branches
  if(id==='result')return ['assembly']
  return ['previews']
}

export function pendingDependencies(nodes,node){
  const reason=node.wait?.for
  const ids=node.status==='locked'?dependencies(node.id):
    reason==='pieces'?Object.keys(nodes).filter(piece):
    reason==='body'||reason==='head'?[reason]:[]
  return ids.filter(id=>!finished(nodes[id]))
}

function unlock(nodes){
  for(const node of Object.values(nodes)){
    if(node.status==='locked'&&dependencies(node.id).every(id=>finished(nodes[id]))){
      node.status=node.heldStatus??(node.resumeStatus?'paused':'ready')
      if(node.summary==='Waiting for the revised fit.')node.summary='Check the revised fit before continuing.'
      delete node.heldStatus
    }
  }
}

// Keep existing renders and messages when suspending final fitting. A legacy
// review can restore its downstream state untouched after four approvals.
// A requested edit invalidates those decisions, never a sibling branch.
function holdFinal(nodes,changed){
  for(const node of [nodes.assembly,nodes.result]){
    if(changed){
      delete node.heldStatus
      delete node.reportedAt
      node.agents=[]
      if(node.resumeStatus)node.resumeStatus='ready'
      if(Object.keys(node.outputs).length)node.rejectedOutputs=node.outputs
      node.summary='Waiting for the revised fit.'
    }else if(node.status!=='locked')node.heldStatus=node.status
    node.status='locked'
  }
}

export function restoreBranchDecisions({nodes}){
  // A legacy completion is not an artist decision. Hold existing final
  // work intact until the four decisions arrive, including any sign-off.
  let changed=false
  for(const node of Object.values(nodes)){
    if(!isFittingBranch(node.id))continue
    // Leave historic outfits that the artist already accepted intact.
    if(piece(node.id)&&nodes.clothing.status==='approved'&&node.status==='done')continue
    if(node.status==='review'&&!node.outputs['review-sheet']&&!node.legacyReview){
      node.legacyReview=true
      changed=true
      continue
    }
    if(node.status!=='done')continue
    node.status='review'
    node.legacyReview=true
    changed=true
  }
  if(changed)holdFinal(nodes,false)
  return changed
}

export function checkSubmission(state,event){
  const node=state.nodes[event.nodeId]
  check(isFittingBranch(event.nodeId)&&!state.paused&&active.includes(node?.status)&&!node.job,
    'Wait for the active fitting step or its review to finish.')
  if(event.type!=='fitPreview'){
    requireEvidence(state.nodes,node,state.tripo,event.stamp)
    if(isApparel(node.id))checkApparelEvidence(state.nodes,node,event.stamp)
  }
}

function resetOutfit(outfit,revision){
  restartApparel(outfit,outfit.apparel,revision)
  if(outfit.outputs['review-sheet']||outfit.outputs['fit-preview']){
    const {'review-sheet':sheet,'fit-preview':preview,...outputs}=outfit.outputs
    outfit.outputs={...outputs,'previous-outfit':preview||sheet}
  }
}

// Invalidate only work derived from this decision. Keep feedback and the
// original brief so an agent can reconstruct the next attempt after reload.
function restart(nodes,id,revision){
  const reset=new Set([id])
  if(id==='clothing'){
    for(const key of Object.keys(nodes))if(piece(key))reset.add(key)
  }
  // Keep the coordinating agent visible while it updates an active wardrobe.
  if(piece(id)&&!active.includes(nodes.clothing.status)){
    check(nodes.clothing.status!=='paused','Resume Clothing before restarting a garment.')
    reset.add('clothing')
  }
  if(piece(id)&&!reset.has('clothing'))resetOutfit(nodes.clothing,revision)
  // The fixed nodes are stored in topological order, followed by garments.
  for(const key of [...Object.keys(titles),...Object.keys(nodes).filter(piece)]){
    if(dependencies(key).some(parent=>reset.has(parent)))reset.add(key)
  }
  for(const key of reset){
    const {title,messages,outputs,resumeStatus,apparel}=nodes[key]
    nodes[key]={...createNode(key,title),messages}
    restartApparel(nodes[key],apparel,revision)
    // A dependency changing must never silently resume a user's paused node.
    if(resumeStatus)nodes[key].resumeStatus='ready'
    if(key==='previews'&&outputs.template)nodes[key].outputs.template=outputs.template
  }
  unlock(nodes)
}

function requireEvidence(nodes,node,tripo,stamp){
  if(node.id==='head')checkHeadEvidence(node,tripo,stamp)
  if(node.id==='ideation')check(node.outputs.master,'Publish the master image first.')
  if(node.id==='previews'){
    check(!node.rejectedOutputs,'Replace the rejected preview before requesting approval.')
    const missing=previewSlots.filter(slot=>!node.outputs[slot])
    check(!missing.length,'Missing preview images: '+missing.join(', ')+'.')
  }
  if(node.id==='clothing')
    check(Object.values(nodes).every(n=>!piece(n.id)||finished(n)),'Wait for user approval of each garment first.')
  if(node.id==='result'){
    check(Object.keys(node.outputs).length,'Publish a final image first.')
    check(!node.rejectedOutputs,'Publish the revised final image before review.')
  }
}

// Release a queue on the same revision as the triggering decision. A
// released step has no live worker until its coordinator actually reports.
export function reduceWizard(state,event){
  const next=transition(state,event)
  for(const node of Object.values(next.nodes)){
    // Artist decisions (including accepting an interim draft) end a wait
    // even when no final progress event came from the coordinator.
    if(node.status!=='working'&&node.resumeStatus!=='working'&&node.heldStatus!=='working'){
      delete node.wait
      delete node.waiting
      continue
    }
    if(!node.wait)continue
    const reason=node.wait.for
    if(reason==='coordinator')continue
    if(reason==='user'?event.type!=='message'||event.nodeId!==node.id:pendingDependencies(next.nodes,node).length)continue
    if(node.status==='paused')node.resumeStatus='ready'
    else if(node.status==='working')node.status='ready'
    else continue
    node.summary=node.wait.action
    delete node.wait
    delete node.waiting
    delete node.reportedAt
  }
  return next
}

function transition(state,event){
  const {type,nodeId,images=[]}=event
  check(Array.isArray(images)&&images.every(id=>typeof id==='string'&&Object.hasOwn(state.images,id)),
    'One or more images are missing.')
  const revision=state.revision+1
  // Copy node records, sharing immutable message histories and image metadata.
  const nodes=Object.fromEntries(Object.entries(state.nodes).map(([id,node])=>[id,{...node}]))
  const next={...state,nodes,revision}
  function post(node,role){
    const text=field(event.text,16000)
    check(text||images.length,'Write a message or attach an image.')
    if(type==='reject')check(text,'Explain what needs to change.')
    const message={id:'message-'+revision,role,text,images:[...images],time:event.time??0}
    node.messages=[...node.messages,message]
  }

  if(type==='instructionsCopied'){
    check(event.wizardId===state.id,'This wizard changed. Copy its instructions again.')
    next.instructionsCopied=true
    return next
  }
  if(['tripo','generation','researchHair'].includes(type)){
    check(typeof event.enabled==='boolean','Choose whether to allow this service.')
    const key={tripo:'tripo',generation:'allowGeneration',researchHair:'allowHair'}[type]
    next[key]=event.enabled
    return next
  }
  if(type==='start'){
    check(!state.started,'This wizard is already running.')
    check(images.length,'Add a reference image to start.')
    post(nodes.ideation,'user')
    next.started=true
    return next
  }

  check(state.started,'Start with a reference image.')
  if((type==='pause'||type==='resume')&&nodeId===undefined){
    check(state.paused===(type==='resume'),'The wizard is already in this state.')
    next.paused=type==='pause'
    if(next.paused)for(const step of Object.values(nodes))if(step.status==='working'&&!step.job)delete step.reportedAt
    return next
  }
  check(!state.paused||type==='message','Resume the wizard first.')

  const node=nodes[type==='add'?'clothing':nodeId]
  check(node&&Object.hasOwn(nodes,node.id),'Unknown wizard node.')
  if(type==='message'||type==='reply'){
    check(type==='message'||node.status!=='paused','Resume this node first.')
    if(node.id==='head'&&type==='message')delete node.headReviews
    post(node,type==='message'?'user':'agent')
    return next
  }
  if(type==='pause'){
    check(active.includes(node.status)||node.status==='review','This node cannot be paused.')
    if(node.status==='working'&&!node.job)delete node.reportedAt
    node.resumeStatus=node.status
    node.status='paused'
    return next
  }
  if(type==='resume'){
    check(node.status==='paused','This node is not paused.')
    node.status=node.resumeStatus
    delete node.resumeStatus
    return next
  }
  check(node.status!=='locked'&&node.status!=='paused','This node is locked or paused.')

  if(['apparelBrief','apparelProof','apparelVerdict'].includes(type)){
    updateApparel(nodes,node,event,revision)
    return next
  }
  if(type==='acceptDraft'){
    check(isApparel(node.id)||node.id==='head','Choose Head, a garment or Clothing.')
    if(node.id==='head')acceptHead(node,event,revision)
    else apparelDecision(nodes,node,event,revision)
    node.status='approved'
    unlock(nodes)
    return next
  }
  // An interim comparison and a submission are different decisions. Only
  // a new review capture can replace the sheet the artist acted on.
  if(type==='fitPreview'){
    checkSubmission(state,event)
    check(fitReferences(nodes,node.id)&&images.length===1,'Compare the approved front and left views first.')
    if(isApparel(node.id))updateApparel(nodes,node,event,revision)
    if(node.id==='head'){
      node.headFrame=event.headFrame
      node.headStamp=event.stamp
      delete node.headReviews
    }
    node.outputs={...node.outputs,'fit-preview':images[0]}
    if(node.id==='body')node.bodyPreviewRevision=revision
    // Evidence is not confirmation that a named worker is still present.
    if(!node.agents.length)node.reportedAt=event.time??Date.now()
    return next
  }
  if(type==='compare'){
    check(node.legacyReview&&isFittingBranch(node.id)&&node.status==='review'&&images.length===1,'Choose a pending legacy review.')
    node.outputs={...node.outputs,'review-sheet':images[0]}
    delete node.legacyReview
    return next
  }
  if(type==='approve'||type==='reject'){
    if(isFittingBranch(node.id)){
      const reject=type==='reject'
      check(node.status==='review'||node.status==='done'||reject&&node.status==='approved','This fit is not awaiting review.')
      check(event.reviewImage===node.outputs['review-sheet'],'This comparison changed. Check the latest image before deciding.')
      if(isApparel(node.id)){
        // Pre-gate pending reviews have no evidence record. Preserve the
        // artist's decision without inventing a verified visual verdict.
        if(!reject&&node.apparel)checkApparelEvidence(nodes,node,event.stamp)
        apparelDecision(nodes,node,event,revision)
      }
      if(reject){
        // The artist may already have explained the problem in this chat.
        if(event.text?.trim()||images.length)post(node,'user')
        node.decision='rejected'
        delete node.accepted
        node.status='ready'
        node.summary='Rejected. Read the latest feedback and submit a revised comparison.'
        delete node.legacyReview
        if(piece(node.id)){
          const outfit=nodes.clothing
          // A previously presented outfit includes the rejected piece.
          // Preserve the other makers' results, chat and any user pause.
          const key=outfit.status==='paused'?'resumeStatus':'status'
          if(['review','approved','done'].includes(outfit[key])){
            outfit[key]='ready'
            outfit.summary='Recheck the outfit after the revised '+node.title+'.'
            outfit.agents=[]
            delete outfit.legacyReview
          }
          resetOutfit(outfit,revision)
        }
        holdFinal(nodes,true)
      }else{
        if(node.id==='clothing')requireEvidence(nodes,node,state.tripo)
        check(node.legacyReview||node.outputs['review-sheet'],'Review the comparison first.')
        node.status='approved'
        delete node.legacyReview
        unlock(nodes)
      }
      return next
    }
    check(node.status==='review','This node is not awaiting review.')
    if(type==='reject'){
      post(node,'user')
      node.status='ready'
      node.summary='Changes requested'
      // Keep rejected images visible for targeted edits, but don't let the
      // same set come back for approval on a progress update or reload.
      if(node.id==='previews')node.rejectedOutputs=node.outputs
    }else{
      requireEvidence(nodes,node,state.tripo)
      node.status='approved'
      unlock(nodes)
    }
    return next
  }
  if(type==='restart'){
    restart(nodes,node.id,revision)
    return next
  }
  if(type==='add'||type==='remove'){
    check(active.includes(nodes.clothing.status)||finished(nodes.clothing),'Clothing is not editable.')
    const id='apparel-'+revision
    if(type==='add'){
      const title=field(event.title,100)
      check(title,'Name the garment.')
      check(Object.keys(nodes).filter(piece).length<64,'The wardrobe already has 64 pieces.')
      nodes[id]=createNode(id,title)
    }else{
      check(piece(node.id),'Only apparel nodes can be removed.')
      const layers=node.apparel?.boundLayers??node.apparel?.layerIds??[]
      check(!layers.length||Array.isArray(event.worn)&&!layers.some(id=>event.worn.includes(id)),
        'Remove the garment from the wardrobe before deleting its review history.')
    }
    // Reopen the parent and its dependants, leaving other pieces intact.
    restart(nodes,type==='add'?id:node.id,revision)
    if(type==='remove')delete nodes[node.id]
    return next
  }

  if(isBranchReview(event)){
    checkSubmission(state,event)
    check(images.length===1&&images[0]!==node.outputs['review-sheet'],'Capture a fresh reference and result comparison before review.')
    node.outputs={...node.outputs,'review-sheet':images[0]}
    if(node.apparel)node.apparel={...node.apparel,preview:images[0]}
    delete node.outputs['fit-preview']
    if(node.id==='body')delete node.bodyPreviewRevision
    if(node.decision==='rejected'&&!event.summary)node.summary='Revised fit ready for review.'
    delete node.decision
    delete node.legacyReview
  }
  const previewReview=node.id==='previews'&&node.status==='review'&&type==='progress'&&event.status==='review'
  if(type==='progress'&&event.status==='done')check(!requiresApproval(node.id),'User approval is required.')
  check(active.includes(node.status)||previewReview,'Restart this node before revising its work.')
  switch(type){
    case 'progress':{
      const status=isBranchReview(event)?'review':event.status??'working'
      check(['working','review','done','error'].includes(status),'Invalid progress status.')
      if(!isBranchReview(event)&&(status==='review'||status==='done'))requireEvidence(nodes,node,state.tripo)
      if(event.wait!==undefined){
        check(!node.job,'Wait for the current job to finish.')
        const reason=event.wait?.for,action=field(event.wait?.action)
        check(status==='working'&&event.agents?.length===0&&action,'A wait needs working status, agents:[] and a next action.')
        check(['user','coordinator'].includes(reason)||reason==='pieces'&&node.id==='clothing'||
          ['body','head'].includes(reason)&&(isApparel(node.id)||node.id==='hair'),'Invalid waiting dependency.')
        node.wait={for:reason,action}
        if(event.summary===undefined)node.summary=''
      }else {
        check(node.status!=='working'||status!=='working'||!node.wait||node.wait.for==='coordinator','Wait for the dependency before assigning work.')
        delete node.wait
      }
      node.agents=roster(event.agents??[])
      if(event.summary!==undefined)node.summary=field(event.summary)
      // An explicit empty roster hands this step back while it waits.
      // Older coordinators can still report a working step without a roster.
      if(status==='working'&&event.agents?.length===0)node.waiting=true
      else delete node.waiting
      node.reportedAt=event.time??Date.now()
      node.status=status
      unlock(nodes)
      break
    }
    case 'output':{
      if(node.id==='head'&&faceViews.includes(event.slot)){
        node.proofStamps={...node.proofStamps,[event.slot]:event.stamp}
        delete node.headReviews
      }
      const slot=event.slot
      check(typeof slot==='string'&&identifier.test(slot)&&!proofSlot(slot)&&!['template','review-sheet','fit-preview','scan-orbit','__proto__','constructor','prototype'].includes(slot),
        'Invalid output slot.')
      check(!isFittingBranch(node.id)||slot!=='comparison',
        'For a matched front and left comparison use humanoit_wizard_publish with slot "fit-preview" and capture:{}. Publish the Head triptych as "triptych".')
      if(node.id==='previews')check(previewSlots.includes(slot),'Choose one of the ten preview slots.')
      check(images.length===1,'Choose one output image.')
      node.outputs={...node.outputs,[slot]:images[0]}
      node.status='working'
      if(!node.agents.length)node.reportedAt=event.time??Date.now()
      if(node.rejectedOutputs&&!Object.values(node.rejectedOutputs).includes(images[0]))delete node.rejectedOutputs
      if(node.id==='previews'){
        // A paired provider job may still be replacing its second view.
        // Its controller requests review when the whole batch is committed.
        if(!node.job&&!node.rejectedOutputs&&previewsComplete(node)){
          node.status='review'
          node.summary='Review the ten views before fitting.'
        }
      }
      break
    }
    case 'headVerdict':
      check(node.id==='head'&&!node.job,'Wait for Head to finish.')
      recordHeadVerdict(node,event)
      break
    case 'surfacePreview':
      delete node.headReviews
      // These internal results come from the editor's measured solve. The
      // public wizard event schema does not accept them from an assistant.
      check(node.id==='head'&&node.scanFile,'Choose a head scan before fitting.')
      node.outputs={...node.outputs}
      if(event.report.orbit&&images.length===1)node.outputs['scan-orbit']=images[0]
      else delete node.outputs['scan-orbit']
      node.surface={...event.report,decision:'preview'}
      node.status='working'
      node.summary='3D fit measured. Review the surface and motion checks.'
      break
    case 'surfaceApplied':
    case 'retainHead':{
      check(node.id==='head'&&node.surface?.decision==='preview','Measure the current head scan before deciding.')
      const retained=type==='retainHead'
      const reason=retained?field(event.reason):''
      if(retained)check(reason,'Describe why the existing head is a better fit.')
      else check(!node.surface.safetyFlags?.length&&!node.surface.motionFlags,'This candidate failed the surface or motion checks.')
      node.surface={...node.surface,decision:retained?'retained':'applied',...(retained&&{reason})}
      node.status='working'
      node.summary=retained?reason:'3D fit applied. Check eyes, lips, skin and the neck join.'
      if(!retained){
        node.outputs={...node.outputs}
        for(const slot of faceViews)delete node.outputs[slot]
        delete node.outputs.comparison
        delete node.outputs['fit-preview']
        delete node.portraitStages
      }
      break
    }
    case 'scanned':
      check(state.tripo&&['body','head'].includes(node.id),'3D scans are disabled or unavailable on this node.')
      check(typeof event.scanId==='string'&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(event.scanId),'Invalid scan ID.')
      check(event.scanFile===`wizard-${node.id}-${event.scanId}.glb`,'Invalid scan filename.')
      delete node.surface
      node.scanId=event.scanId
      node.scanFile=event.scanFile
      node.status='working'
      break
    default: throw Error('Unknown wizard event.')
  }
  return next
}
