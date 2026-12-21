// Only the editor binds a capture to the active layers and their inputs.
// Reviewers supply judgments. An artist can keep an unfinished draft without
// changing those judgments. Keep previous decisions even across restarts.
export const isPiece=id=>/^apparel-\d+$/.test(id)
export const isApparel=id=>id==='clothing'||isPiece(id)
export const proofSlot=slot=>slot.startsWith('apparel-proof-')
export const openDefects=node=>(node.apparel?.defects??[]).filter(d=>!d.closedAt)
const roles=['critic','maker','lead']
const active=node=>['ready','working','error'].includes(node.status)
const pieces=nodes=>Object.values(nodes).filter(node=>isPiece(node.id))
const sameIds=(a,b)=>a.length===b.length&&a.every(id=>b.includes(id))
const identity=value=>value.trim().normalize('NFKC').toLowerCase()
const validText=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max

function history({defects=[],reviews=[],decisions=[],layerIds=[],boundLayers=layerIds}={},since){
  return {defects,reviews,decisions,boundLayers,since,proofs:[],
    verdict:defects.some(d=>!d.closedAt&&d.verdict==='REWORK')?'REWORK':'UNVERIFIED'}
}

function clearProofs(node){
  node.outputs=Object.fromEntries(Object.entries(node.outputs).filter(([slot])=>!proofSlot(slot)))
}

export function restartApparel(node,previous,revision){
  if(!previous)return
  clearProofs(node)
  node.apparel=history(previous,revision)
}

function missingProofs(node){
  const a=node.apparel
  const missing=[]
  if(a?.legacyClothing)missing.push('Legacy clothing is visible. Replace it with reviewable wardrobe layers, hide it or accept this preview as a draft.')
  if(!a?.maker)missing.push('Missing garment brief with the visible layers, maker and defining features.')
  if(!a?.preview||![node.outputs['fit-preview'],node.outputs['review-sheet']].includes(a.preview))
    missing.push('Missing fresh matched fit-preview.')
  if(!a?.layerIds?.length)return missing
  const current=a.proofs.filter(p=>!p.stale&&node.outputs[p.slot]===p.imageId)
  const has=(kind,feature)=>current.some(p=>p.kind===kind&&(!feature||p.feature===feature))
  for(const feature of a.features??[]){
    if(!has('detail',feature))missing.push('Missing a matched detail for '+feature+'.')
  }
  if(isPiece(node.id)&&a.layerIds.length>1){
    const covered=new Set(current.filter(p=>p.kind==='detail').map(p=>p.meta?.layerId))
    for(const id of a.layerIds){
      if(!covered.has(id))missing.push('Missing a matched detail for layer '+id+'.')
    }
  }
  if(!has('light'))missing.push('Missing material light sweep.')
  if(a.motion)for(const angle of ['front','left']){
    if(!has('motion-'+angle))missing.push('Missing current garment motion from the '+angle+'.')
  }
  return missing
}

function missingReviews(node){
  const a=node.apparel
  if(!a?.maker||!a.layerIds.length&&!openDefects(node).length)return []
  return roles.filter(role=>!a.reviews.some(r=>r.revision>=a.since&&r.role===role&&r.verdict==='PASS'))
}

function dependencies(nodes,node){
  if(node.id!=='clothing')return []
  const errors=[]
  const children=pieces(nodes)
  const covered=children.flatMap(n=>n.apparel?.layerIds??[])
  if(children.some(n=>!['approved','done'].includes(n.status)))errors.push('Wait for user approval of each garment first.')
  for(const n of children){
    if(n.apparel?.draft)errors.push(n.title+' was accepted as a draft. '+n.apparel.exceptions.join(' '))
    else if(['approved','done'].includes(n.status)&&n.apparel?.verdict!=='PASS')errors.push(n.title+' has no verified review.')
  }
  const layers=node.apparel?.layerIds
  if(layers&&!sameIds(layers,covered))errors.push('Match every visible outfit layer to its own approved garment brief.')
  return errors
}

function needsChange(node){
  return openDefects(node).some(d=>d.verdict==='REWORK'&&d.stamp===node.apparel.stamp)
}

function missing(node){
  const errors=missingProofs(node)
  if(needsChange(node))
    errors.unshift('Correct the visible defect before reviewing this version again.')
  for(const role of missingReviews(node)){
    errors.push('Missing '+(role==='critic'?'independent critic':role)+' approval.')
  }
  return errors
}

export function draftExceptions(nodes,node){
  const defects=openDefects(node).map(d=>d.verdict+' #'+d.revision+' '+d.notes)
  return [...defects,...dependencies(nodes,node),...missing(node)]
}

export function canAcceptDraft(nodes,node){
  return isApparel(node.id)&&active(node)&&!!node.apparel?.stamp&&!!node.outputs['fit-preview']&&
    (node.id!=='clothing'||pieces(nodes).every(n=>['approved','done'].includes(n.status)))&&draftExceptions(nodes,node).length>0
}

export function apparelNextStep(nodes,node,stamp=node.apparel?.stamp){
  if(!isApparel(node.id)||['paused','locked'].includes(node.status))return
  if(node.apparel?.stamp&&node.apparel.stamp!==stamp)
    return {label:'Outfit changed',action:'Check the visible layers and renew apparelBrief and evidence for this version.'}
  if(!active(node))return
  const label=node.apparel?.verdict??'UNVERIFIED'
  const blocked=dependencies(nodes,node)[0]
  if(blocked)return {label,action:blocked}
  if(!node.apparel?.maker&&!node.apparel?.legacyClothing)return {label,action:'Send apparelBrief with the visible layers, maker, defining features and weakest feature.'}
  const action=missing(node)[0]
  if(!action)return {label:'Ready for review',action:'Request review with progress, status review and agents:[] while the same garment is visible.'}
  if(missingProofs(node).length||needsChange(node))return {label,action}
  const role=missingReviews(node)[0],defects=openDefects(node)
  const close=role==='lead'&&defects.length?' Recheck and include correction and closes for '+defects.map(d=>d.revision).join(', ')+'.':''
  return {label,action:action+' Record the '+role+' findings with apparelVerdict.'+close}
}

function current(node,stamp){
  if(!stamp||stamp!==node.apparel?.stamp)throw Error('Outfit changed. Refresh apparelBrief and capture fresh proof.')
}

export function checkApparelEvidence(nodes,node,stamp){
  const error=draftExceptions(nodes,node)[0]
  if(error)throw Error(error)
  current(node,stamp)
  if(node.apparel.layerIds.length&&node.apparel.verdict!=='PASS')throw Error('Complete the visual review first.')
}

function brief(node,event,revision){
  const {maker,features,weakest,layerIds,motion,stamp,dependencyStamp,legacyClothing}=event
  if(!validText(maker,80)||!Array.isArray(layerIds)||layerIds.length>64||
    !layerIds.every(id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(id))||
    new Set(layerIds).size!==layerIds.length||isPiece(node.id)&&!layerIds.length)
    throw Error('Name the maker and unique visible layers for this garment.')
  if(!Array.isArray(features)||features.length>32||!features.every(f=>validText(f,80))||
    new Set(features.map(identity)).size!==features.length||
    (layerIds.length?!features.includes(weakest):features.length||weakest))
    throw Error('List distinct defining features and name the weakest one.')
  if(typeof motion!=='boolean')throw Error('Check whether the outfit needs motion proof.')
  const a=history(node.apparel,revision)
  // Preserve the layer identities even when a restart or a different
  // brief clears the captures. They protect the artist's decisions.
  if(isPiece(node.id))a.boundLayers=[...new Set([...a.boundLayers,...layerIds])]
  node.apparel={...a,maker:maker.trim(),layerIds:[...layerIds],features:[...features],weakest,motion,stamp,dependencyStamp,legacyClothing}
  clearProofs(node)
  delete node.outputs['fit-preview']
}

function preview(node,event,revision){
  const {layerIds,motion,stamp,images,dependencyStamp}=event
  const a=node.apparel
  if(isPiece(node.id)&&!a?.maker)throw Error('Send apparelBrief to identify the garment before previewing.')
  const changed=a?.stamp!==stamp
  if(changed&&(!Array.isArray(layerIds)||typeof motion!=='boolean'))throw Error('Check the visible layers and motion before previewing.')
  if(changed&&isPiece(node.id)&&!sameIds(layerIds,a.layerIds))throw Error('The garment changed. Refresh apparelBrief first.')
  if(changed)clearProofs(node)
  const keep=!changed||a?.maker&&sameIds(layerIds,a.layerIds)
  const legacyClothing=event.legacyClothing??(!changed&&a.legacyClothing)
  node.apparel={...(keep?a:{}),...history(a,revision),stamp,legacyClothing,preview:images[0],
    ...(changed?{layerIds:[...layerIds],motion,dependencyStamp}:{proofs:a.proofs})}
}

function proof(node,event,revision){
  const {kind,feature,images}=event
  const a=node.apparel
  if(!a?.maker||!a.layerIds.length)throw Error('Declare the garment with apparelBrief first.')
  if(images?.length!==1||!['detail','light','motion-front','motion-left'].includes(kind)||
    (kind==='detail'||feature!==undefined)&&!a.features.includes(feature))
    throw Error('Capture the requested garment proof for a declared feature.')
  const layer=a.layerIds.indexOf(event.meta?.layerId)
  const grouped=isPiece(node.id)&&a.layerIds.length>1
  if(kind==='detail'&&layer<0&&(grouped||event.meta?.layerId!==undefined))
    throw Error('Capture a matched detail of a layer in the garment brief.')
  const suffix=grouped?'-'+layer:''
  const slot='apparel-proof-'+(kind==='detail'?'detail-'+a.features.indexOf(feature)+suffix:kind)
  const proofs=[...a.proofs.filter(p=>p.slot!==slot),{slot,kind,feature,imageId:images[0],meta:event.meta}]
  node.outputs={...node.outputs,[slot]:images[0]}
  node.apparel={...a,...history(a,revision),proofs}
}

function defect(node,revision,verdict,notes){
  const a=node.apparel
  const defects=[...a.defects,{revision,verdict,notes,stamp:a.stamp}]
  // Keep the last comparison available as a draft, never as fresh evidence.
  const proofs=a.proofs.map(p=>({...p,stale:true}))
  node.apparel={...a,...history({...a,defects},revision+1),proofs,preview:undefined}
}

function review(node,event,revision){
  const a=node.apparel
  const {role,reviewer,notes,verdict,correction,closes}=event
  if(!a?.maker||!a.layerIds.length&&!openDefects(node).length)throw Error('Declare the garment with apparelBrief first.')
  if(!roles.includes(role)||!validText(reviewer,80)||!validText(notes,2000)||!['PASS','REWORK','UNVERIFIED'].includes(verdict))
    throw Error('Name the reviewer, verdict and findings.')
  const who=identity(reviewer)
  if((role==='maker')!==(who===identity(a.maker))||
    a.reviews.some(r=>r.revision>=a.since&&r.role!==role&&identity(r.reviewer)===who))
    throw Error('Use distinct reviewers for maker, independent critic and lead.')
  const pending=openDefects(node)
  const closing=verdict==='PASS'&&role==='lead'&&pending.length
  if(closing){
    if(!validText(correction,2000)||!Array.isArray(closes)||!sameIds(pending.map(d=>d.revision),closes))
      throw Error('Recheck each defect. Include correction and closes for all open defect revisions.')
  }else if(closes!==undefined||correction!==undefined)throw Error('Only the final lead PASS can close open defects.')
  if(verdict==='PASS'){
    const error=missingProofs(node)[0]
    if(error)throw Error(error)
    if(needsChange(node))throw Error('Correct the visible defect before reviewing this version again.')
    const next=missingReviews(node)[0]
    if(next!==role)throw Error(next?'Record the '+next+' review first.':'This version already passed.')
  }
  const reviews=[...a.reviews,{revision,role,reviewer:reviewer.trim(),notes:notes.trim(),verdict,correction,closes}]
  node.apparel={...a,reviews}
  if(verdict!=='PASS')defect(node,revision,verdict,notes)
  else if(role==='lead'){
    node.apparel.verdict='PASS'
    node.apparel.defects=a.defects.map(d=>d.closedAt?d:{...d,closedAt:revision})
  }
}

export function updateApparel(nodes,node,event,revision){
  if(!isApparel(node.id)||!active(node)||node.job)throw Error('Choose an active garment or Clothing.')
  if(typeof event.stamp!=='string'||!event.stamp)throw Error('Check the current garment in the editor.')
  if(event.type==='apparelBrief')brief(node,event,revision)
  else if(event.type==='fitPreview')preview(node,event,revision)
  else{
    current(node,event.stamp)
    if(event.type==='apparelProof')proof(node,event,revision)
    else{
      const blocked=dependencies(nodes,node)[0]
      if(event.verdict==='PASS'&&blocked)throw Error(blocked)
      review(node,event,revision)
    }
  }
  if(!node.agents.length)node.reportedAt=event.time??Date.now()
}

export function apparelDecision(nodes,node,event,revision){
  const a=node.apparel??history(undefined,revision)
  const draft=event.type==='acceptDraft'
  const reject=event.type==='reject'
  const decision=reject?'rejected':draft?'draft':'approved'
  const exceptions=draft?draftExceptions(nodes,node):undefined
  if(draft){
    if(!canAcceptDraft(nodes,node)||event.reviewImage!==node.outputs['fit-preview'])
      throw Error('Check the latest fit-preview and each garment approval before accepting this draft.')
    current(node,event.stamp)
    node.outputs={...node.outputs,'review-sheet':event.reviewImage}
    delete node.outputs['fit-preview']
    node.summary='Accepted as shown. '+exceptions.join(' ').slice(0,470)
    delete node.decision
    node.agents=[]
  }
  node.apparel={...a,draft,exceptions,decisions:[...a.decisions,{revision,decision,exceptions}]}
  if(!draft&&!reject&&event.fitStamp)node.apparel.fitStamp=event.fitStamp
  if(reject)defect(node,revision,'REWORK',event.text?.trim()||node.messages.findLast(m=>m.role==='user')?.text||'Artist requested changes.')
}
