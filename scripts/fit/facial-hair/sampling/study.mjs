import {createFigure} from '../../../../src/studio/figure.js'
import {reviewLook} from '../../../../src/automation/review-capture.js'
import {resolvePipeline} from '../../../../src/studio/preview-pipelines.js'
import {groomMismatch} from '../../../../src/portrait/fiber-recipe.js'
import {fit} from './fit.mjs'
import {open,check,sheet} from './editor.mjs'

const names={brow:'Fitted brow fibers',beard:'Beard',mustache:'Mustache'}

async function decode(file,width,height){
  const bmp=await createImageBitmap(file,{colorSpaceConversion:'none'})
  try{
    if(bmp.width!==width||bmp.height!==height)throw Error('Density and confidence must match the approved photograph dimensions.')
    const g=new OffscreenCanvas(width,height).getContext('2d')
    g.drawImage(bmp,0,0)
    const rgba=g.getImageData(0,0,width,height).data
    return Uint8Array.from({length:width*height},(_,i)=>{
      const value=rgba[4*i]
      if(value!==rgba[4*i+1]||value!==rgba[4*i+2]||rgba[4*i+3]!==255)throw Error('Use an opaque linear grayscale PNG.')
      return value
    })
  }finally{bmp.close()}
}

async function roots({ctx,frame},expected,inspect){
  const figure=await createFigure(ctx.body)
  try{
    figure.update(frame,resolvePipeline(reviewLook(ctx.s.look,'head')).look)
    const result={}
    for(const [layer,ids] of Object.entries(expected)){
      const fibers=figure.group.getObjectByName(names[layer])?.userData?.faceFibers
      if(!fibers)throw Error('No active '+layer+' layer.')
      const actual=[...fibers.roots,...fibers.shavedRoots].map(r=>r.id),seen=new Set(actual)
      const changed=ids?.filter(id=>!seen.has(id)).length??0
      if(actual.length!==seen.size)throw Error('Duplicate '+layer+' strand identity.')
      if(ids&&(changed||seen.size!==ids.length))
        throw Error('The '+layer+' roots diverged. Predicted '+ids.length+', found '+actual.length+', lost '+changed+'.')
      result[layer]={strands:fibers.roots.length,shaved:fibers.shavedRoots.length,changed}
    }
    if(inspect)await inspect(figure)
    return result
  }finally{figure.dispose()}
}

async function observe(session,figure,lab,fields,front,side,previous){
  const {diagnostics}=await import('./diagnostics.mjs')
  const sizes=await Promise.all([front,side].map(async file=>{
    const image=await createImageBitmap(file)
    try{return [image.width,image.height]}finally{image.close()}
  }))
  return diagnostics(session,figure,lab,fields,sizes,previous)
}

const asBlob=object=>new Blob([JSON.stringify(object)],{type:'application/json'})

export async function study(input,options){
  const [file,front,side,packet,...maps]=input.files
  const session=await open(file)
  const {ctx,frame}=session
  const {lab,head,report}=await check(session,front,side,packet,options.original,options.baseline)
  const photo=await createImageBitmap(front)
  const {width,height}=photo
  photo.close()
  const fields={}
  for(const name of options.layers){
    const [d,c]=maps.splice(0,2)
    fields[name]={width,height,density:await decode(d,width,height),confidence:await decode(c,width,height)}
  }
  if(options.baseline){
    const mismatch=groomMismatch(ctx.s.look,ctx.body)
    if(mismatch)throw Error(mismatch)
    const expected=Object.fromEntries(Object.keys(options.baseline.reopened).map(k=>[k,null]))
    let readings,fitted
    const before=await roots(session,expected,async figure=>{
      readings=await observe(session,figure,lab,fields,front,side)
      if(options.length){
        const {fitLengths,correctBrowArcs}=await import('./length.mjs')
        fitted=fitLengths(session,figure,lab,fields,options.length)
        if(fields.brow){
          const lengths=new Map(readings.result.brow.filter(r=>r.active).map(r=>[r.id,r.lengthMm]))
          correctBrowArcs(session,figure,fitted,lengths,reviewLook)
        }
      }
    })
    for(const [layer,row] of Object.entries(before)){
      const known=options.baseline.reopened[layer]
      if(known.strands!==row.strands||known.shaved!==row.shaved)
        throw Error('Baseline strand roster changed for '+layer+'.')
    }
    const {result,...checks}=readings
    if(fitted){
      const previous=Object.fromEntries(Object.entries(result).map(([key,rows])=>
        [key,new Map(rows.filter(r=>r.active).map(r=>[r.id,r.lengthMm]))]))
      const {patch,ids,summary}=fitted
      return {head:Array.from(head),result:{...report,before,previousContacts:checks,summary},
        patch,ids,front,side,lab,fields,previous,length:options.length,before:await sheet(ctx,front,side)}
    }
    return {head:Array.from(head),result:{...report,before,...checks},observations:asBlob(result)}
  }
  const {patch,summary,ids,beforeIds,mismatch}=fit({body:ctx.body,s:ctx.s,frame,lab,fields})
  const result={...report,summary,sourceMismatch:mismatch,before:await roots(session,beforeIds)}
  return {head:Array.from(head),result,patch,ids,front,side,lab,fields,before:await sheet(ctx,front,side)}
}

export async function verify(input,{ids,front,side,lab,fields,previous,patch,length,result:baseline},diagnostic){
  const session=await open(input.files[0]),{ctx}=session
  const mismatch=groomMismatch(ctx.s.look,ctx.body)
  if(mismatch)throw Error(mismatch)
  if(previous&&JSON.stringify(patch.faceGroomPhoto.lengths)!==JSON.stringify(ctx.s.look.faceGroomPhoto?.lengths))
    throw Error('Length samples did not survive editor reload.')
  let observations,checks
  const bindings=await roots(session,ids,diagnostic?async figure=>{
    const {result,...contacts}=await observe(session,figure,lab,fields,front,side,previous)
    checks=contacts
    if(previous){
      const {checkLengths,checkContacts}=await import('./length.mjs')
      checkContacts(baseline.previousContacts,contacts)
      checks.arcs=checkLengths(result,length)
    }
    observations=asBlob(result)
  }:null)
  return {after:await sheet(ctx,front,side),bindings,observations,checks}
}
