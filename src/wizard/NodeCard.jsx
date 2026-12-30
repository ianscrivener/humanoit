import React,{useEffect,useLayoutEffect,useRef,useState} from 'react'
import {createPortal} from 'react-dom'
import {
  ArrowDown, Blend, Brush, Check, ChevronLeft, ChevronRight, CircleAlert, CircleCheck, CircleX, Download, Eye,
  Clock, Copy, Images, Layers, LoaderCircle, LockKeyhole, Pause, PersonStanding, Play, RotateCcw,
  ScanFace, Shirt, UserRoundCheck, X, ZoomIn
} from 'lucide-react'
import {Composer} from './Composer.jsx'
import {ApparelReview,DraftDecision,DraftExceptions} from './ApparelReview.jsx'
import {isApparel,proofSlot} from './apparel.js'
import {headStep} from './head.js'
import {isFittingBranch} from './model.js'
import {overviewContent} from './overview.js'
import {drawPiece,piecePreview} from './piece-preview.js'
import {nodePhase,phases,phaseLabel,scheduleText} from './status.js'
import './cards.css'

const stages={
  ideation:[Blend,'The full-length portrait will appear here.'],
  previews:[Images,'Approve the portrait to generate ten matched views.'],
  body:[PersonStanding,'Match proportions in the front, left and back views.'],
  head:[ScanFace,'Fit facial features against both bald head views.'],
  hair:[Brush,'Match the silhouette, texture and hairline to the fitted head.'],
  clothing:[Shirt,'Each garment gets its own fitting and conversation.'],
  assembly:[Layers,'Check the dressed character against the front and side views.'],
  result:[UserRoundCheck,'Review the assembled character and approve the final fit.']
}
const badges={
  locked:LockKeyhole,ready:Play,handoff:Copy,copied:Check,waiting:Clock,queued:Clock,inactive:Clock,
  working:LoaderCircle,review:Eye,rejected:CircleX,approved:CircleCheck,acceptedDraft:Eye,done:CircleCheck,paused:Pause,error:CircleAlert
}
const sets=[['body','Body'],['dressed','Dressed'],['face','Bald head'],['hair','With hair']]
const angles=['Front','Left','Back']
// Keep the bald and dressed sets aligned by angle, including both portraits.
const reviewViews=[
  ['body-front','Body front'],['body-side','Body left'],['body-back','Body back'],
  ['face-front','Face front'],['face-side','Face left'],
  ['dressed-front','Outfit front'],['dressed-side','Outfit left'],['dressed-back','Outfit back'],
  ['hair-front','Hair front'],['hair-side','Hair left']
]
const tokenCount=new Intl.NumberFormat()
const clock=new Intl.DateTimeFormat(undefined,{hour:'numeric',minute:'2-digit'})

function IconButton({label,icon:Icon,...props}){
  return <button type="button" className="hw-card-icon" title={label} aria-label={label} {...props}><Icon size={15}/></button>
}

function FitDecision({title,busy,decide}){
  return <div className="hw-card-decision hw-review-actions">
    <button type="button" className="hw-card-btn" disabled={busy} onClick={()=>decide('reject')}>Reject</button>
    <button type="button" className="hw-card-btn hw-card-approve" disabled={busy} onClick={()=>decide('approve')}>
      <Check size={14}/>Approve {title}
    </button>
  </div>
}

function Viewer({items,initial,imageUrl,close,reviewImage,children}){
  const dialog=useRef(null)
  const [index,setIndex]=useState(initial)
  const [zoom,setZoom]=useState(1)
  const [loaded,setLoaded]=useState(null)
  const {id,label}=items[index]
  const url=imageUrl(id)
  function cycle(delta){
    setIndex(i=>(i+delta+items.length)%items.length)
    setZoom(1)
  }
  useEffect(()=>{
    const el=dialog.current
    el.showModal()
    return ()=>el.close()
  },[])
  return createPortal(
    <dialog ref={dialog} className="hw-viewer" aria-label="Inspect image" onCancel={close}
      onKeyDown={event=>{
        event.stopPropagation()
        if(event.target.tagName==='INPUT')return
        if(event.key==='ArrowRight')cycle(1)
        if(event.key==='ArrowLeft')cycle(-1)
      }}>
      <div className="hw-viewer-bar">
        {items.length>1&&<>
          <IconButton label="Previous image" icon={ChevronLeft} onClick={()=>cycle(-1)}/>
          <span>{index+1} / {items.length}</span>
          <IconButton label="Next image" icon={ChevronRight} onClick={()=>cycle(1)}/>
        </>}
        <strong title={label}>{label}</strong>
        <ZoomIn size={14}/>
        <input type="range" aria-label="Image magnification" min="1" max="5" step=".25" value={zoom}
          onChange={e=>setZoom(Number(e.target.value))}/>
        <IconButton label="Close preview" icon={X} onClick={close}/>
      </div>
      <div className="hw-viewer-scroll" key={id}>
        {url?<img src={url} alt={label} onLoad={()=>setLoaded(id)}
          style={{width:zoom*100+'%',height:zoom*100+'%'}}/>:'Preview unavailable'}
      </div>
      {url&&id===loaded&&id===reviewImage&&children}
    </dialog>,document.querySelector('.hw-root'))
}

function PreviewSet({outputs,thumbnail,started}){
  const count=Object.keys(outputs).filter(slot=>slot!=='template').length
  return <div className={started?'hw-views hw-compact':'hw-views'}>
    {!started&&<div className="hw-caption"><span>Reference views</span><span>{count} / 10</span></div>}
    <div className="hw-views-grid">
      <span>{started&&count+' / 10'}</span>{angles.map(angle=><span key={angle}>{angle}</span>)}
      {sets.map(([prefix,name],i)=><React.Fragment key={prefix}>
        <strong>{name}</strong>
        {['front','side','back'].map((side,index)=>{
          const key=prefix+'-'+side
          if(i>1&&index===2)return <span key={key}>—</span>
          return <div className="hw-view" key={key}>
            {outputs[key]?thumbnail(outputs[key],name+' · '+angles[index]):<Images size={14}/>}
          </div>
        })}
      </React.Fragment>)}
    </div>
  </div>
}

function Guide({copied}){
  return <div className="hw-guide">
    <h3>How it works</h3>
    <ol>
      <li><strong>Drop in your references</strong>
        Type or dictate what to keep from each photo, then click Start.</li>
      <li><strong>{copied?'Instructions copied':'Copy LLM instructions'}</strong>
        {copied?'Paste the instructions into your trusted assistant’s chat.':
          'Use the button above, then paste the instructions into your assistant’s chat.'}</li>
      <li><strong>Watch your LLM build the character</strong>
        Review the portrait, follow each step and ask for changes here.</li>
    </ol>
  </div>
}

function Activity({node,phase}){
  const count=phase==='working'?node.agents.length:0
  const label=phase==='inactive'&&node.reportedAt?'Last report '+clock.format(node.reportedAt):
    phase==='queued'?'Next step':phase==='working'?'Progress':'Last report'
  return <details className="hw-activity">
    <summary>
      <ChevronRight size={14}/>
      <strong>{count?count+(count===1?' agent':' agents'):label}</strong>
      {node.summary&&<span title={node.summary}>{node.summary}</span>}
    </summary>
    {node.summary&&<p>{node.summary}</p>}
    {count>0&&node.agents.map(agent=><div key={agent.id} className="hw-agent">
      <strong>{agent.name}</strong>
      <span>{agent.tokens==null?'Tokens unavailable':tokenCount.format(agent.tokens)+' tokens'}</span>
      {agent.summary&&<div>{agent.summary}</div>}
    </div>)}
  </details>
}

function Conversation({node,thumbnail,state}){
  const list=useRef(null)
  const following=useRef(true)
  const [away,setAway]=useState(false)
  const latest=node.messages.at(-1)
  function bottom(){
    const el=list.current
    el.scrollTop=el.scrollHeight
    following.current=true
    setAway(false)
  }
  useLayoutEffect(()=>{
    if(following.current||latest?.role==='user')bottom()
  },[latest?.id])
  useLayoutEffect(()=>{
    const el=list.current
    // Opening the roster, adding images or growing the composer changes
    // the space for the log even if no new message has arrived.
    const observer=new ResizeObserver(()=>{if(following.current)bottom()})
    observer.observe(el)
    observer.observe(el.firstElementChild)
    return ()=>observer.disconnect()
  },[])
  return <div className="hw-thread">
    <div className="hw-messages" ref={list} role="log" aria-label={node.title+' conversation'}
      onScroll={({currentTarget:el})=>{
        following.current=el.scrollHeight-el.scrollTop-el.clientHeight<12
        setAway(!following.current)
      }}>
      <div className="hw-history">
        {!latest&&<span className="hw-empty-thread">Send feedback or attach a screenshot here.</span>}
        {node.messages.map(message=><div key={message.id} className="hw-message" data-role={message.role}>
          <div><strong>{message.role==='user'?'You':message.role==='agent'?'Agent':'System'}</strong>
            <time>{clock.format(message.time)}</time></div>
          {message.text&&<p>{message.text}</p>}
          {!!message.images.length&&<div className="hw-message-images">
            {message.images.map((id,i)=><React.Fragment key={i}>
              {thumbnail(id,state.images[id]?.name||'Attachment '+(i+1))}
            </React.Fragment>)}
          </div>}
        </div>)}
      </div>
    </div>
    {away&&<button className="hw-card-btn hw-latest" type="button" onClick={bottom}><ArrowDown size={13}/>Latest</button>}
  </div>
}

function ReviewSheet({outputs,thumbnail}){
  const items=reviewViews.map(([slot,label])=>({id:outputs[slot],label}))
  return <div className="hw-review-sheet" role="group" aria-label="Review the ten reference views">
    {items.map(({id,label},index)=><figure key={label}>
      {thumbnail(id,label,{items,initial:index})}
      <figcaption>{label}</figcaption>
    </figure>)}
  </div>
}

function PieceImage({plan,url}){
  const ref=useRef(null)
  const {kind,angle,top,bottom,offset}=plan
  useEffect(()=>{
    const canvas=ref.current
    if(!canvas||!url)return
    // Graph cards stay mounted while navigating. Decode only visible crops
    // and release the large source image once the thumbnail is painted.
    let image
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return
      observer.disconnect()
      image=new Image()
      image.onload=()=>{
        drawPiece(canvas,image,{kind,angle,top,bottom,offset})
        image=null
      }
      image.src=url
    })
    observer.observe(canvas)
    return ()=>{
      observer.disconnect()
      if(image)image.onload=null
    }
  },[kind,url,angle,top,bottom,offset])
  if(kind==='detail')return <img className="hw-piece-image" loading="lazy" src={url} alt="" draggable={false}/>
  return <canvas className="hw-piece-image" key={[url,angle,top,bottom,offset].join(':')} ref={ref}/>
}

function PieceFocus({plan,imageUrl,overview=false}){
  const url=imageUrl(plan.id)
  const single=plan.kind==='reference'
  const secondary=overview&&plan.kind==='crop'&&!(plan.angle==='front'&&plan.offset)
  return <div className="hw-piece-focus" data-single={single} data-second={!!secondary}>
    <div className="hw-graph-legend"><b>Reference</b>{!single&&<b>Result</b>}</div>
    {url&&<PieceImage plan={plan} url={url}/>}
    {secondary&&url&&<PieceImage plan={{...plan,offset:0,angle:plan.angle==='side'?'front':'side'}} url={url}/>}
  </div>
}

function Comparison({url,piece,imageUrl,reviewing,portrait,previous,preview,draft,accepted,open}){
  const [side,showSide]=useState(false)
  if(piece)return <button type="button" className="hw-piece-button"
    aria-label={draft?'Preview draft':'Inspect reference vs result'} disabled={!url} onClick={open}>
    <PieceFocus plan={piece} imageUrl={imageUrl}/>
    <span>{piece.angle==='side'?'Left':'Front'} {piece.kind==='detail'?'detail':'crop'}
      <b><ZoomIn size={14}/>{draft?'Preview draft':accepted?'Accepted draft':previous?'Previous comparison':'View full sheet'}</b>
    </span>
  </button>
  if(reviewing)return <div className="hw-review-comparison">
    <button type="button" className="hw-compare-frame" aria-label="Inspect reference vs result" disabled={!url} onClick={open}>
      {url&&<img src={url} draggable={false} alt="" style={{objectPosition:portrait&&side?'bottom':'top'}}/>}
    </button>
    <div className="hw-compare-tools">
      {portrait?<div role="group" aria-label="Comparison angle">
        <button aria-pressed={!side} onClick={()=>showSide(false)}>Front</button>
        <button aria-pressed={side} onClick={()=>showSide(true)}>Left profile</button>
      </div>:<strong>Reference vs result</strong>}
      <button type="button" onClick={open} disabled={!url}><ZoomIn size={14}/>View both angles</button>
    </div>
  </div>
  return <button type="button" className="hw-comparison"
    aria-label={draft?'Preview draft':'Inspect reference vs result'} disabled={!url} onClick={open}>
    {url?<img src={url} alt="" draggable={false}/>:<Images size={16}/>}
    <strong>{draft?'Preview draft':accepted?'Accepted draft':preview?'Fit preview · Both angles':previous?'Previous comparison':'Reference vs result'}</strong>
    <span><ZoomIn size={14}/>Enlarge</span>
  </button>
}

function Assets({node,thumbnail,template,children}){
  const slots=Object.entries(node.outputs).filter(([key])=>key!=='template')
  return <>
    {!slots.length&&template}
    <details className="hw-assets">
      <summary><ChevronRight size={14}/><Images size={14}/>{slots.length?'Template and views':'Reference views'} <span>{slots.length} / 10</span></summary>
      {slots.length>0&&template}
      {children}
    </details>
    {slots.length>0&&<div className="hw-asset-strip">
      {slots.map(([slot,image])=><React.Fragment key={slot}>{thumbnail(image,slot.replaceAll('-',' '))}</React.Fragment>)}
    </div>}
  </>
}

function OverviewList({state,rows,imageUrl}){
  return <div className="hw-graph-progress">
    {rows.map(row=>{
      const phase=nodePhase(state,row),Badge=badges[phase]
      const src=row.image&&imageUrl(row.image)
      return <div key={row.id} style={{'--hw-row-color':phases[phase].color}}>
        {src&&<img src={src} draggable={false} alt=""/>}
        <b>{row.title}</b><Badge size="1.05em"/>
      </div>
    })}
  </div>
}

// Keep the same column order on every branch. The full-resolution sheets
// keep their captions, while these smaller frames share a readable legend.
function OverviewComparison({id,url}){
  const portrait=id==='head'||id==='hair'
  return <div className="hw-graph-pairs" data-portrait={portrait}>
    <div className="hw-graph-legend"><b>Reference</b><b>Result</b></div>
    {['front','side'].map(angle=><div key={angle} className="hw-graph-angle" data-angle={angle}>
      <div><img src={url} draggable={false} alt=""/></div>
    </div>)}
  </div>
}

// Keep the underlying card mounted so a trip to Fit all preserves drafts.
export function NodeOverview({state,pieces,node,imageUrl,phase=node.status}){
  const Icon=stages[node.id]?.[0]||Shirt
  const {kind,images,rows,caption,piece}=overviewContent(state.nodes,node,pieces)
  const matched=kind==='matched'&&imageUrl(images[0].id)
  return <div className="hw-graph-label" data-kind={kind} aria-hidden="true">
    {piece?<PieceFocus plan={piece} imageUrl={imageUrl} overview/>:
      matched?<OverviewComparison id={node.id} url={matched}/>:
      rows?<OverviewList state={state} rows={rows} imageUrl={imageUrl}/>:
      images?.length?<div className="hw-graph-images" data-count={images.length}>
        {images.map(({slot,id})=>{
          const src=id&&imageUrl(id)
          return <div key={slot} data-slot={slot}>
            {src?<img src={src} draggable={false} alt=""/>:<Images size="32%"/>}
          </div>
        })}
      </div>:<Icon size="1.65em" strokeWidth={1.6}/>}
    <strong>{node.title}</strong>
    <div className="hw-graph-phase">{caption&&<small>{caption}</small>}<span>{phaseLabel(node,phase)}</span></div>
  </div>
}

export function NodeCard({node,state,imageUrl,act,busy,downloadScan,phase=nodePhase(state,node)}){
  const {id,status,title,outputs}=node
  const [Icon,description]=stages[id]||[Shirt,'Fit this piece on the dressed character.']
  const BadgeIcon=badges[phase]
  const [viewer,setViewer]=useState(null)
  const [reject,setReject]=useState(false)
  const [restart,setRestart]=useState(false)
  const active=state.started&&!state.paused
  const initial=id==='ideation'&&!state.started
  const fitting=isFittingBranch(id)
  const reviewingFit=active&&fitting&&status==='review'
  const preview=fitting&&!reviewingFit&&outputs['fit-preview']
  const sheet=preview||fitting&&outputs['review-sheet']
  const apparel=isApparel(id)
  const draft=(apparel||id==='head')&&preview
  const accepted=phase==='acceptedDraft'
  const review=status==='review'&&active&&!fitting
  const reviewPreviews=review&&id==='previews'
  const reopen=active&&fitting&&(status==='approved'||status==='done')
  const rejecting=(review||reopen)&&reject
  const step=id==='head'&&headStep(state)
  const slots=Object.entries(outputs).filter(([slot,image])=>slot!=='template'&&image!==sheet&&!proofSlot(slot))
  const note=scheduleText(state,node,phase)
  const hasActivity=phase==='working'&&node.agents.length>0||!!node.summary&&!note.includes(node.summary)
  useEffect(()=>{setReject(false);setRestart(false)},[status,state.paused])
  function action(type){
    const event={type,nodeId:id}
    if(type==='acceptDraft')event.reviewImage=preview
    if(fitting&&(type==='approve'||type==='reject'))event.reviewImage=outputs['review-sheet']
    // The wizard reports stale comparisons outside the modal.
    act(event).catch(()=>{}).finally(()=>{if(event.reviewImage)setViewer(null)})
  }
  function thumbnail(imageId,label,gallery){
    const url=imageUrl(imageId)
    return <button type="button" className="hw-thumbnail" aria-label={'Inspect '+label} title={label}
      disabled={!url} onClick={()=>{
        if(gallery)return setViewer(gallery)
        const items=[...Object.values(outputs),...node.messages.flatMap(m=>m.images)]
          .map(image=>({id:image,label:image===sheet?title+' · Reference vs result':state.images[image]?.name||title}))
        const index=items.findIndex(item=>item.id===imageId)
        items[index].label=label
        setViewer({items,initial:index})
      }}>
      {url?<img src={url} draggable="false" alt={label}/>:<Images size={16}/>}
    </button>
  }
  const template=id==='previews'&&<div className="hw-template">
    {thumbnail(outputs.template,'Fitting template')}
    <span><strong>Fitting template</strong>Sent with the approved portrait for all six preview requests.</span>
  </div>
  const views=id==='previews'&&<PreviewSet outputs={outputs} thumbnail={thumbnail} started={state.started}/>
  const piece=piecePreview(state.nodes,node)
  const comparison=sheet?<Comparison piece={piece} imageUrl={imageUrl} url={imageUrl(sheet)} reviewing={reviewingFit} portrait={id==='head'||id==='hair'}
    draft={draft} accepted={accepted} previous={!reviewingFit&&node.decision==='rejected'} preview={preview}
    open={()=>setViewer({items:[{id:sheet,label:title+(draft?' · Draft':accepted?' · Accepted draft':' · Approved views vs fitted result')}],initial:0})}/>:piece&&<PieceFocus plan={piece} imageUrl={imageUrl}/>
  const details=<>
    {step&&<div className="hw-head-step" title={step.action}>
      <ScanFace size={14}/><strong>{step.label}</strong>
      {node.surface?.meanMm!=null&&<span title={node.surface.dense?
        "Mean distance on fixed facial samples. The solver can see these vertices. Check triangle centres separately.":
        "Mean distance on held-out scan samples for the measured candidate"}>
        {node.surface.meanMm.toFixed(2)} mm · {node.surface.motionFlags?
          node.surface.motionFlags+' flagged poses':node.surface.dense?
            node.surface.dense.moved.toLocaleString()+' vertices · '+node.surface.dense.jawSteps+' jaw checks':node.surface.blinkSteps+' blink checks'}
      </span>}
    </div>}
    {phase==='handoff'&&<p>Click <strong>Copy LLM instructions</strong> above and paste them into your assistant’s chat.</p>}
    {phase==='waiting'&&<p>Instructions copied. Paste them into your assistant’s chat to start the build.</p>}
    {reviewPreviews?<React.Fragment key="review">
      <ReviewSheet outputs={outputs} thumbnail={thumbnail}/>
      <details className="hw-assets">
        <summary><ChevronRight size={14}/>Fitting template</summary>
        {template}
      </details>
    </React.Fragment>:id==='previews'?<Assets node={node} thumbnail={thumbnail} template={template}>{views}</Assets>:slots.length>0&&
      <div className="hw-outputs">
        {slots.map(([slot,image])=>{
          const label=slot==='comparison'&&fitting?'Earlier capture':slot==='review-sheet'?'Previous comparison':slot.replaceAll('-',' ')
          return <figure key={slot}>{thumbnail(image,label)}<figcaption>{label}</figcaption></figure>
        })}
      </div>}
    {id==='hair'&&<label className="hw-hair-access">
      <input type="checkbox" checked={state.allowHair} disabled={busy}
        onChange={e=>act({type:'researchHair',enabled:e.target.checked}).catch(()=>{})}/>
      <span>Allow local SAFE-Hair from portrait this session<br/>
        <a href="./licenses/SAFE-Hair.txt" target="_blank" rel="noopener noreferrer">Internal noncommercial research only</a></span>
    </label>}
    {node.scanId&&<button type="button" className="hw-card-btn" disabled={busy}
      onClick={()=>downloadScan(node.scanId)}><Download size={14}/> Download Tripo mesh (.glb)</button>}
  </>
  return <article className="hw-card" aria-label={title} data-status={status} data-phase={phase}
    style={{'--hw-status':phases[phase].color}}>
    <div className="hw-card-header">
      <Icon size={17}/><h3 title={title}>{title}</h3>
      <span className="hw-card-status" role="status"><BadgeIcon size={14}/>{phaseLabel(node,phase)}</span>
      {active&&['working','review','error','done','approved'].includes(status)&&
        <IconButton label="Restart step" icon={RotateCcw} disabled={busy} onClick={()=>setRestart(!restart)}/>}
      {active&&['ready','working','review','error','paused'].includes(status)&&
        <IconButton label={status==='paused'?'Resume step':'Pause step'} icon={status==='paused'?Play:Pause}
          disabled={busy} onClick={()=>action(status==='paused'?'resume':'pause')}/>}
    </div>
    {restart&&active&&<div className="hw-card-decision">
      <span>Clear this work and dependent fits? Chat stays.</span>
      <button type="button" className="hw-card-btn" onClick={()=>setRestart(false)}>Cancel</button>
      <button type="button" className="hw-card-btn" disabled={busy} onClick={()=>action('restart')}>Restart</button>
    </div>}
    {initial?<div className="hw-card-intro">
      <Guide copied={state.instructionsCopied}/>
      <Composer placeholder="Optional · Use the hair from photo 1 and the coat from photo 2…"
        submitLabel="Start" requireImages large disabled={busy||state.paused}
        onSubmit={({text,files})=>act({type:'start',text,files})}/>
    </div>:<>
      <div className={'hw-card-main'+(state.started?' hw-chat-main':'')}>
        {!state.started?(id==='previews'?<><p>{description}</p>{template}{views}</>:
          <div className="hw-card-wait"><Icon size={32} strokeWidth={1.3}/><span>{description}</span></div>):
          <>
            <div className={'hw-node-info'+(reviewPreviews?' hw-review-info':sheet?' hw-fit-info':'')} key={sheet||'info'}>
              {note&&<p>{note}</p>}
              {reviewingFit&&node.legacyReview&&!sheet&&<button className="hw-card-btn" disabled={busy}
                title="Capture the current character beside the approved front and side views" onClick={()=>action('compare')}>
                <Images size={15}/>Compare current fit</button>}
              {apparel&&status!=='locked'?<ApparelReview node={node} nodes={state.nodes} thumbnail={thumbnail}>
                {comparison}
              </ApparelReview>:comparison}
              {(id==='result'||id==='assembly')&&state.nodes.clothing.apparel?.draft&&
                <DraftExceptions exceptions={state.nodes.clothing.apparel.exceptions}/>}
              {['head','assembly','result'].includes(id)&&state.nodes.head.accepted&&
                <DraftExceptions title="face" exceptions={state.nodes.head.accepted.exceptions}/>}
              {sheet?(step||slots.length>0||id==='hair'||node.scanId)&&<details className="hw-assets">
                <summary><ChevronRight size={14}/>Details{slots.length>0&&' and images'}</summary>
                {details}
              </details>:details}
              {hasActivity&&<Activity node={node} phase={phase}/>}
            </div>
            <Conversation node={node} thumbnail={thumbnail} state={state}/>
          </>}
      </div>
      {state.started&&<div className="hw-card-controls">
        {reviewingFit&&<FitDecision title={title} busy={busy} decide={action}/>}
        {/* This replaces Approve in the same place, so a second click on Approve can land here. Never reject on that click. */}
        {reopen&&<div className="hw-card-decision hw-fit-reopen">
          {reject?<><span>Explain what needs to change.</span>
            <button type="button" className="hw-card-btn" onClick={()=>setReject(false)}>Cancel</button>
          </>:<button type="button" className="hw-card-btn" disabled={busy} onClick={()=>setReject(true)}>Request changes</button>}
        </div>}
        {reviewPreviews&&!reject&&<p className="hw-review-note">{state.tripo?'Approval starts one paid Tripo head scan with your paired assistant.':'Approval unlocks Body, Head, Hair and Clothing.'}</p>}
        {review&&<div className={'hw-card-decision'+(reviewPreviews&&!reject?' hw-review-actions':'')}>
          {reject?<><span>Explain what needs to change.</span>
            <button type="button" className="hw-card-btn" onClick={()=>setReject(false)}>Cancel</button>
          </>:<>
            <button type="button" className="hw-card-btn" disabled={busy} onClick={()=>setReject(true)}>{reviewPreviews?'Request changes':'Reject…'}</button>
            <button type="button" className="hw-card-btn hw-card-approve" disabled={busy} onClick={()=>action('approve')}>
              <Check size={14}/>{reviewPreviews?'Approve 10 views':id==='result'?'Approve character':'Approve'}</button>
          </>}
        </div>}
        <Composer placeholder={rejecting?'Describe the changes you want…':
            phase==='rejected'?'Add feedback for the next fit…':'Message the agent…'}
            requireText={rejecting} disabled={busy} submitLabel={rejecting?(reviewPreviews?'Send request':'Reject'):'Send'}
            onSubmit={({text,files})=>act({type:rejecting?'reject':'message',nodeId:id,text,files,...(rejecting&&reopen&&{reviewImage:outputs['review-sheet']})})}/>
      </div>}
    </>}
    {viewer&&<Viewer {...viewer} imageUrl={imageUrl} close={()=>setViewer(null)} reviewImage={reviewingFit?sheet:draft}>
      {reviewingFit?<FitDecision title={title} busy={busy} decide={action}/>:
        <DraftDecision state={state} node={node} busy={busy} decide={action}/>}
    </Viewer>}
  </article>
}
