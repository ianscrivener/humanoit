import {fitReferences,fitSources,isFittingBranch,previewSlots} from './model.js'
import {isApparel,isPiece} from './apparel.js'
import {piecePreview} from './piece-preview.js'

const fitIds=Object.keys(fitSources)
const primary=['front','side','left','back','dressed-front','dressed-side','dressed-back','final','master']
const image=(slot,id)=>({slot,id})
const gallery=(images,caption)=>({kind:'gallery',images:images.slice(0,4),caption})

function captures(node){
  const slots=Object.keys(node.outputs).filter(slot=>slot!=='template'&&
    !(isFittingBranch(node.id)&&['comparison','fit-preview','review-sheet'].includes(slot)))
  const ordered=primary.filter(slot=>slots.includes(slot))
  // Prefer matched camera angles over arbitrary attachments like a brief.
  return (ordered.length?ordered:slots).map(slot=>image(slot,node.outputs[slot]))
}

export function overviewContent(nodes,node,pieces){
  const {id,outputs,status}=node
  if(id==='ideation'){
    if(outputs.master)return gallery([image('master',outputs.master)])
    const refs=node.messages.find(m=>m.role==='user'&&m.images.length)?.images||[]
    return gallery(refs.map((id,i)=>image('ref-'+i,id)),refs.length?refs.length+(refs.length===1?' ref':' refs'):undefined)
  }
  if(id==='previews'){
    // Stable slots let a profile arrive before the front without moving tiles.
    const images=previewSlots.map(slot=>image(slot,outputs[slot]))
    const count=images.filter(({id})=>id).length
    if(!count&&outputs.template)return gallery([image('template',outputs.template)],'Template')
    return {kind:'views',images:count?images:[],caption:status==='locked'?undefined:count+'/'+images.length}
  }
  if(id==='assembly'&&(status==='locked'||!Object.keys(outputs).length)){
    const rows=fitIds.map(key=>nodes[key])
    return {kind:'approvals',rows,caption:rows.filter(row=>row.status==='approved').length+'/'+rows.length}
  }
  if(status==='locked')return {kind:'empty'}
  if(isFittingBranch(id)){
    const slot=outputs['fit-preview']?'fit-preview':'review-sheet'
    if(isPiece(id)){
      const piece=piecePreview(nodes,node)
      if(!piece)return {kind:'empty'}
      const caption=piece.kind==='reference'?'Ref only':outputs['fit-preview']?'Draft':
        node.decision==='rejected'?'Previous':undefined
      return {kind:'piece',piece,caption}
    }
    if(outputs[slot]){
      const caption=slot==='review-sheet'&&node.decision==='rejected'?'Previous':
        slot==='fit-preview'&&isApparel(id)?'Draft':undefined
      return {kind:'matched',images:[image(slot,outputs[slot])],caption}
    }
    if(id==='clothing'&&pieces.length){
      const rows=pieces.map(key=>nodes[key])
      const complete=row=>row.status==='done'||row.status==='approved'
      const count=rows.filter(complete).length
      if(rows.length>4)rows.sort((a,b)=>Number(complete(a))-Number(complete(b)))
      return {kind:'garments',caption:count+'/'+rows.length,
        rows:rows.slice(0,4).map(row=>({...row,image:row.outputs['fit-preview']||row.outputs['review-sheet']||captures(row)[0]?.id}))}
    }
    if(id==='head'){
      const face=['triptych','eyes','lips','scan-orbit','scan-view'].filter(slot=>outputs[slot])
      if(face.length)return gallery(face.map(slot=>image(slot,outputs[slot])))
    }
    const views=captures(node).filter(({slot})=>primary.includes(slot))
    if(views.length)return gallery(views)
    const refs=fitReferences(nodes,id)
    if(refs)return gallery([image('front',refs.front),image('side',refs.side)],'Refs')
  }
  return gallery(captures(node))
}
