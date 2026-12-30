// Head has its own order even while Body, Hair and Clothing are independent.
// Both the live graph and the MCP poll use the same decision about what is next.
export const lipGuidance='For a reviewed closed-mouth patch, follow the local 3D lip fit in humanoit://face. Check the cut, fit front contours, side silhouette and curvature together, then verify lower-lip slope and the full face. Use fitPortrait lip-shape for photo-only geometry and lips for color. Preserve a reviewed 3D fit.'
export const faceViews=['triptych','eyes','lips']
// Previously a Head render with three angles was stored under "comparison".
// Keep that evidence on resume, but never present it as a matched sheet.
const missingViews=node=>faceViews.filter(slot=>!node.outputs[slot]||node.headStamp&&node.proofStamps?.[slot]!==node.headStamp)
const denseHint='For a remaining surface gap on a placed face, use a fresh wizard-linked humanoit_head_overview, inspect humanoit_head_mask, then preview humanoit_fit_dense_head. Check both lips and the chin underside before applying. '
const compare='For a comparison call humanoit_wizard_publish with nodeId "head", slot "fit-preview", capture:{}. The editor pairs approved face-front and face-side with the fitted front and left profile. Keep original photos for detail checks only.'

export function headStep(state){
  const head=state.nodes.head
  if(!head||state.paused||!['ready','working','error'].includes(head.status))return
  if(head.job)return {label:head.job==='scan'?'Tripo scan':head.job==='fitPortrait'?'Portrait fit':'Photo fit',
    action:'Poll until the Head job clears. Never submit a second job while one is running.'}
  if(state.tripo&&!head.scanFile)return {label:head.status==='error'?'Resume Tripo scan':'Tripo scan first',
    action:'Use scan on head with the same approved views. This reuses a saved task. If you already have a private head mesh use humanoit_head_overview with wizardId and its file instead. Never restart the node to retry a download.'}
  if(head.scanFile&&!head.surface)return {label:'Fit the 3D surface',
    action:'Use humanoit_head_overview with wizardId and head.scanFile. Mark seven landmarks, then run humanoit_fit_head with guardMotion and refine. For a verified bald head use intensive:true. Check scan-orbit, volume validity, crown, rear and triangle centres. Keep the editor unchanged until the decision.'}
  if(head.surface?.decision==='preview'&&head.surface.safetyFlags?.length)return {label:'Check the flagged fit',
    action:'The measured candidate failed safety checks. Inspect '+head.surface.safetyFlags.join(', ')+'. Recheck the seven marks with the same scan, or use retainHead with the measured reason. Do not apply an unsafe fit.'}
  if(head.surface?.decision==='preview')return {label:'Review the surface fit',
    action:(head.surface.orbit?'Inspect scan-orbit, both distance directions and the worst contour. ':'')+
      (head.surface.dense?'Check triangle centres, under-chin coverage, protected motion and the jaw sweep. ':'Review the held-out distances, regressions and motion. ')+'Apply a safe improvement via humanoit_apply_head_fit, or use retainHead with the specific reason for keeping the original. Refresh an expired preview from the same file.'}
  const last=head.headReviews?.at(-1)
  if(last&&last.verdict!=='PASS')return {label:'Rework Head',action:last.notes+' Recheck and publish a fresh fit-preview.'}
  const missing=missingViews(head)
  if(missing.length)return {label:'Eyes, lips and skin',
    action:(head.scanFile&&!head.surface?.dense?denseHint:'')+
      (head.surface?.orbit?'Recheck geometry edits with humanoit_verify_head using the same overviewId. ':'')+'Check pitch and scale first. '+lipGuidance+' Check eyes, brows, skin, lighting and neck. Publish supporting Head captures in slots '+missing.join(', ')+'. '+compare}
  if(last?.role==='lead')return {label:'Head ready for review',action:'Keep the character unchanged. Request review with agents:[] and inspect the fresh review-sheet.'}
  if(last?.role==='critic')return {label:'Lead inspection',action:'Inspect this exact preview and crops personally. Record lead headVerdict with geometry, portrait and motion findings.'}
  return {label:'Check likeness and motion',
    action:compare+' Inspect front, profile, light sweep, expressions and neck join. Record headVerdict critic then lead on the same preview. Rework every visible defect.'}
}

export function checkHeadEvidence(node,tripo,stamp){
  if(tripo||node.scanFile){
    if(!node.scanFile)throw Error('Tripo is enabled. Complete or recover the Head scan first. Use the approved previews without restarting.')
    if(!['applied','retained'].includes(node.surface?.decision))
      throw Error('Review the 3D surface first. Use humanoit_head_overview with wizardId, then humanoit_fit_head and apply the reviewed fit or explain why the original is better with retainHead.')
  }
  const missing=missingViews(node)
  if(missing.length)throw Error('Publish the fitted Head views first in slots '+missing.join(', ')+'.')
  if(!stamp||node.headStamp!==stamp||!node.outputs['fit-preview']||
    !['critic','lead'].every(role=>node.headReviews?.some(r=>r.role===role&&r.verdict==='PASS'&&r.preview===node.outputs['fit-preview'])))
    throw Error('A fresh Head fit-preview and independent critic and lead headVerdict PASS are required.')
}

export function checkHeadOrder(state,event){
  const head=state.nodes.head
  if(event.nodeId!=='head')return
  if(event.type==='scan'){
    if(head.scanFile)throw Error('A Head scan is already available. Reuse head.scanFile with humanoit_head_overview and wizardId.')
    return
  }
  if(!state.tripo&&!head.scanFile)return
  if(!head.scanFile)throw Error('Start the Tripo head scan first. Send scan on head, then poll for head.scanFile.')
  if(event.type==='fitPhotos')throw Error('Fit the 3D Head with humanoit_head_overview and humanoit_fit_head. Use fitPortrait for appearance after the surface review.')
  if(event.type==='fitPortrait'&&!['applied','retained'].includes(head.surface?.decision))
    throw Error('Review the 3D head fit before fitting portrait details.')
}

// Bind the matched pair, crops and both decisions to one actual editor state.
// The digest is computed locally and never accepted from the MCP client.
export async function headStamp(ctx){
  if(ctx.motion?.active||ctx.motion?.dynamic||ctx.loading||ctx.pending)
    throw Error('Stop motion and finish editing before checking Head.')
  const bytes=new TextEncoder().encode(JSON.stringify(ctx.s))
  const hash=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,'0')).join('')
}

export function recordHeadVerdict(node,event){
  const {stamp,preview,role,reviewer,verdict,notes,geometry,portrait,motion}=event
  if(!stamp||node.headStamp!==stamp||preview!==node.outputs['fit-preview'])
    throw Error('Publish a new Head fit-preview for this version before critique.')
  const previous=node.headReviews??[]
  if(previous.some(r=>r.verdict!=='PASS'))throw Error('Correct the defects and publish a new Head fit-preview.')
  if(verdict==='PASS'){
    const missing=faceViews.filter(slot=>!node.outputs[slot]||node.proofStamps?.[slot]!==stamp)
    if(missing.length)throw Error('Refresh Head captures for this version: '+missing.join(', '))
    if(role==='lead'){
      const critic=previous.find(r=>r.role==='critic')
      if(!critic||critic.reviewer.trim().toLowerCase()===reviewer.trim().toLowerCase())
        throw Error('An independent critic must pass this candidate before the lead.')
      if(!geometry||!portrait||!motion)throw Error('Include geometry, portrait and motion evidence for lead PASS.')
    }
  }
  const entry={preview,role,reviewer,verdict,notes,geometry,portrait,motion}
  node.headReviews=role==='critic'?[entry]:[...previous.filter(r=>r.role==='critic'),entry]
  node.summary=verdict+' · '+notes.slice(0,470)
}

const openReviews=node=>(node.headReviews??[]).filter(r=>r.verdict!=='PASS'&&r.preview===node.outputs['fit-preview'])
export const headExceptions=node=>openReviews(node)
  .flatMap(r=>[r.verdict+' · '+r.notes,r.geometry,r.portrait,r.motion]).filter(Boolean)

// Without a critique on this exact preview there is nothing to put on record.
export function canAcceptHead(node){
  return node.id==='head'&&!node.job&&['ready','working','error'].includes(node.status)&&openReviews(node).length>0
}

// The artist can keep a face that review did not pass. This records their
// decision and the open differences. The verdict stays as the critic left it.
export function acceptHead(node,event,revision){
  const preview=node.outputs['fit-preview']
  if(!canAcceptHead(node)||event.reviewImage!==preview)
    throw Error('Check the latest Head fit-preview and its critique before accepting this draft.')
  if(!event.stamp||event.stamp!==node.headStamp)
    throw Error('The character changed. Publish and critique a new Head fit-preview first.')
  const exceptions=headExceptions(node)
  node.accepted={revision,preview,exceptions}
  node.outputs={...node.outputs,'review-sheet':preview}
  delete node.outputs['fit-preview']
  node.summary='Accepted as shown. '+exceptions.join(' ').slice(0,470)
  node.agents=[]
  delete node.decision
}
