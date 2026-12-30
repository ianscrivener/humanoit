import React from 'react'
import {ChevronRight} from 'lucide-react'
import {apparelNextStep,canAcceptDraft,draftExceptions,openDefects} from './apparel.js'
import {canAcceptHead,headExceptions} from './head.js'

const captions={light:'Material light test','motion-front':'Motion · Front','motion-left':'Motion · Left'}
const decisions={draft:'Accepted as shown',approved:'Approved',rejected:'Requested changes'}

function Issues({items}){
  return items?.length?<ul className="hw-apparel-issues">
    {items.map((text,i)=><li key={i}>{text}</li>)}
  </ul>:null
}

export function DraftExceptions({exceptions,title='clothing'}){
  return <details className="hw-assets hw-apparel-exceptions">
    <summary><ChevronRight size={14}/><strong>Includes a {title} draft accepted as shown</strong></summary>
    <Issues items={exceptions}/>
  </details>
}

export function DraftDecision({state,node,busy,decide}){
  if(state.paused||node.status==='paused')return null
  const head=node.id==='head'
  if(head&&!canAcceptHead(node))return <p className="hw-draft-footer">Wait for an independent critique of this comparison.</p>
  if(!head&&!canAcceptDraft(state.nodes,node))return <p className="hw-draft-footer">
    {node.apparel?.verdict==='PASS'?'Visual review complete. Wait for the submitted comparison to approve this fit.':
      apparelNextStep(state.nodes,node)?.action||'Review the latest comparison before continuing.'}
  </p>
  return <div className="hw-draft-footer">
    <div>
      <strong>Draft · Visual review {(head?node.headReviews.at(-1).verdict:node.apparel?.verdict)||'UNVERIFIED'}</strong>
      <p>Continue with this version and keep the following exceptions on record.</p>
      <Issues items={head?headExceptions(node):draftExceptions(state.nodes,node)}/>
    </div>
    <button className="hw-card-btn" type="button" disabled={busy} onClick={()=>decide('acceptDraft')}>
      Accept as shown
    </button>
  </div>
}

function Evidence({apparel,thumbnail}){
  if(!apparel.proofs?.length)return null
  const items=apparel.proofs.map(({imageId,kind,feature,stale,meta})=>{
    const label=kind==='detail'?feature+(feature===apparel.weakest?' · Weakest view':''):captions[kind]||kind
    const layer=apparel.layerIds?.length>1&&meta?.layerId
    return {id:imageId,label:(stale?'Previous · ':'')+label+(layer?' · Layer '+layer:'')}
  })
  return <div className="hw-outputs hw-apparel-evidence" role="group" aria-label="Clothing evidence">
    {items.map(({id,label},index)=><figure key={id}>
      {thumbnail(id,label,{items,initial:index})}
      <figcaption title={label}>{label}</figcaption>
    </figure>)}
  </div>
}

function ReviewHistory({apparel}){
  const {reviews=[],decisions:history=[]}=apparel
  const entries=[...reviews,...history].sort((a,b)=>b.revision-a.revision)
  if(!entries.length)return null
  return <details className="hw-assets">
    <summary><ChevronRight size={14}/>Review history <span>{entries.length}</span></summary>
    {entries.map(entry=><div key={entry.revision} className="hw-apparel-entry">
      <strong>{entry.decision?'You · '+decisions[entry.decision]:
        entry.reviewer+' · '+entry.role+' · '+entry.verdict}</strong> · Rev {entry.revision}
      {entry.notes&&<p>{entry.notes}</p>}
      {entry.correction&&<p>{entry.correction}</p>}
      {entry.closes?.length>0&&<p>Closed revisions {entry.closes.join(', ')}</p>}
      <Issues items={entry.exceptions}/>
    </div>)}
  </details>
}

export function ApparelReview({nodes,node,thumbnail,children}){
  const {apparel={}}=node
  const step=apparelNextStep(nodes,node)
  const verdict=apparel.verdict||'UNVERIFIED'
  const defects=openDefects(node)
  const count=apparel.features?.length?apparel.features.length+1+(apparel.motion?2:0):0
  const captured=apparel.proofs?.filter(p=>!p.stale).length||0
  return <section className="hw-apparel" aria-label="Clothing review">
    <div className="hw-caption">
      <strong data-verdict={verdict}>Visual review · {verdict}</strong>
      {apparel.layerIds?.length>1?<span title={step?.action}>
        {captured} {captured===1?'capture':'captures'} · {apparel.layerIds.length} layers
      </span>:count>0?<span title={step?.action}>{captured} / {count} checks captured</span>:
        step&&<span title={step.action}>Awaiting evidence</span>}
    </div>
    {defects.length>0&&<>
      <strong>Open defects</strong>
      <Issues items={defects.map(d=>d.notes)}/>
    </>}
    {children}
    {apparel.draft&&<details className="hw-assets">
      <summary><ChevronRight size={14}/>Accepted exceptions <span>{apparel.exceptions.length}</span></summary>
      <Issues items={apparel.exceptions}/>
    </details>}
    <Evidence apparel={apparel} thumbnail={thumbnail}/>
    <ReviewHistory apparel={apparel}/>
  </section>
}
