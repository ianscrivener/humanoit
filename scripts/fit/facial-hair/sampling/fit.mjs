import {bodyFrameScore} from '../../../../src/character/body-controls.js'
import {browStyle} from '../../../../src/portrait/brows.js'
import {browFollicles} from '../../../../src/portrait/brow-fibers.js'
import {projector as binder} from '../../../../src/portrait/attachment.js'
import {photoGrids,samplePhoto,normalizeGroomPhoto} from '../../../../src/portrait/photo-field.js'
import {createGroomSampler} from '../../../../src/portrait/face-groom.js'
import {fidelitySettings} from '../../../../src/portrait/fidelity-settings.js'
import {bindGroom,groomForSurface,groomMismatch} from '../../../../src/portrait/fiber-recipe.js'
import {plantFacialRoots,activeFacialRoots,rootCoverage,rootDensity} from '../../../../src/portrait/facial-roots.js'
import {fittedSites} from '../../../../src/portrait/beard-sites.js'
import {projector} from './project.mjs'

const clamp=(n,max=1)=>Math.max(0,Math.min(max,n))
const blend=(prior,target,w)=>prior+w*(target-prior)

export function encodeSites(rows){
  const count=rows.length
  if(!count)return
  const bytes=new Uint8Array(7*count),view=new DataView(bytes.buffer)
  let last=-1
  rows.sort((a,b)=>a[0]-b[0])
  for(const [i,[id,d,variation=0]] of rows.entries()){
    if(!Number.isInteger(id)||id<=last||id%2||id>0xffffffff||!(d>0&&d<=2&&variation>=0&&variation<=1))
      throw Error('Invalid or duplicate facial hair site '+id+' with density '+d+'.')
    view.setUint32(7*i,id,true)
    view.setUint16(7*i+4,Math.max(1,Math.round(65535*d/2)),true)
    view.setUint8(7*i+6,Math.round(255*variation))
    last=id
  }
  let binary=''
  for(let k=0;k<bytes.length;k+=8192)binary+=String.fromCharCode(...bytes.subarray(k,k+8192))
  return {version:1,data:btoa(binary).match(/.{1,2048}/g)}
}

function neutralGrid(layer){
  const {width,height}=photoGrids[layer]
  return Array.from({length:2},()=>Array.from({length:width*height*3},(_,i)=>i%3?0:100))
}

// Never change a root location or roll a new random number. The measured
// field changes the cutoff compared with the engine's stable rank.
export function browFit(look,candidates,observations){
  const locks=new Map((look.faceGroomPhoto?.locks??[]).map(row=>[row[0],row]))
  for(const c of candidates){
    const id=c.root.id,obs=observations.get(id)
    const {t,y,side}=c,old=locks.get(id)
    const grid=samplePhoto(look,'brow',side,t,y)
    if(!obs?.confidence&&!grid)continue
    const prior=clamp((grid?.density??1)*(old?.[1]??100)*.01,2)
    const amount=obs?blend(prior,2*obs.amount,obs.confidence):prior
    let d=Math.round(100*clamp(amount,2))
    if(!obs?.confidence&&c.coverage>0){
      const base=.005*clamp(look.browDensity??68,100)*c.coverage
      if(base>0&&(c.rank<base*prior)!==(c.rank<base*d*.01))
        d=Math.floor(100*c.rank/base)+Number(c.rank<base*prior)
    }
    const xy=key=>Math.round(100*(grid?.confidence??0)*(grid?.[key]??0))||0
    const u=old?.[2]??xy('dx'),v=old?.[3]??xy('dy')
    locks.set(id,[id,d,u,v,(old?.[4]??1)|(obs?.confidence?1:0),old?.[5]??id])
  }
  return [...locks.values()].sort((a,b)=>a[0]-b[0])
}

function activeBrow(look,candidates,anchor){
  const paint=createGroomSampler(look,'brows'),active=[]
  if(paint.guides)for(const c of candidates)paint.candidate(c.position,c.root.id)
  const density=clamp((look.browDensity??68)*.01)*.5
  if(density)for(const c of candidates){
    const {position,t,y,side,root,coverage,rank}=c
    const photo=samplePhoto(look,'brow',side,t,y,root.id,anchor,root)
    const edit=paint(position,root.id,photo)
    if(edit.density&&(edit.guide||rank<density*coverage*edit.density))active.push(root.id)
  }
  return active
}

// Recover the existing probability, including regional cuts and hidden
// underside skin, before changing from a procedural to a per-root groom.
function priorAmount(look,layer){
  const coverage=rootDensity(look,layer),fitted=fittedSites(look,layer)?.sites
  const center=look.faceGroomPhoto?.mustacheSites?.centerFill
  return ({field,position:p,id})=>{
    const base=coverage(field)
    if(!fitted){
      const photo=samplePhoto(look,layer,field.side,Math.abs(p.x)*1000,p.y*1000-1600)
      return base*rootCoverage(field,look.mustacheCenterFill)*(photo?.density??1)
    }
    const factor=layer==='beard'?1-.88*field.zones[2]:1
    const fill=field.centerExtra&&center!==undefined&&center!==look.mustacheCenterFill
      ?rootCoverage(field,look.mustacheCenterFill)/Math.max(1e-6,rootCoverage(field,center)):1
    return base*fill*(fitted.get(id)?.density??0)/factor
  }
}

export function lowerFit(look,layer,candidates,observations,legacy){
  const prior=priorAmount(look,layer)
  const previous=fittedSites(look,layer)?.sites
  const rows=[]
  for(const c of candidates){
    const {id}=c,obs=observations.get(id)
    // The extended cut also widens the coverage of some existing roots.
    // Evaluate the old cut on its own stock, including the old jaw edge.
    const source=previous||!legacy?c:legacy.get(id)
    const old=source?clamp(prior(source),2):0
    let d=obs?clamp(blend(old,2*obs.amount,obs.confidence),2):old
    if(!obs?.confidence){
      // Rounding to a 16-bit probability must not flip an unobserved rank.
      const rank=c.rank,scale=65535/2,quantized=Math.round(d*scale)/scale
      if((old>rank)!==(quantized>rank))d=(Math.floor(rank*scale)+Number(old>rank))/scale
    }
    if(d>0)rows.push([id,d,previous?.get(id)?.variation??0])
  }
  const sites=encodeSites(rows)
  if(layer==='mustache'&&sites)sites.centerFill=look.mustacheCenterFill??0
  const grid=neutralGrid(layer)
  for(let i=0;i<2;i++)if(look.faceGroomPhoto?.[layer]?.[i])grid[i]=look.faceGroomPhoto[layer][i]
  // The fitted decoder divides by the 12% neck calibration. Neutralize all
  // other regional multipliers here, retaining their effect in the field.
  const controls=layer==='beard'?{beardDensity:100,beardCheeks:100,beardChin:100,beardSoulPatchDensity:-1,
    beardNeckDensity:12,beardJawDensity:-1,beardSideburnDensity:-1}:{beardMustacheDensity:100}
  if(!sites){
    for(const side of grid)for(let i=0;i<side.length;i+=3)side[i]=0
    if(layer==='beard')controls.beardDensity=controls.beardNeckDensity=0
    else controls.beardMustacheDensity=0
  }
  return {controls,grid,sites}
}

function summarize(candidates,obs,before,after){
  const was=new Set(before),now=new Set(after)
  const bins=Array.from({length:5},()=>({n:0,before:0,after:0}))
  let added=0,removed=0,unobservedChanged=0,bare=0,bareActive=0
  for(const c of candidates){
    const id=c.root?.id??c.id,read=obs.get(id)
    if(was.has(id)!==now.has(id)){
      if(now.has(id))added++
      else removed++
      if(!read?.confidence)unobservedChanged++
    }
    if(!read||read.confidence<.7)continue
    const bin=bins[Math.min(4,Math.floor(5*read.amount))]
    bin.n++;bin.before+=+was.has(id);bin.after+=+now.has(id)
    if(!read.amount&&read.confidence>.99999){bare++;bareActive+=+now.has(id)}
  }
  return {stock:candidates.length,observed:obs.size,before:was.size,after:now.size,added,removed,
    unobservedChanged,bare,bareActive,bins}
}

export function fit({body,s,frame,lab,fields}){
  const look={...s.look,...fidelitySettings(s.look)},prior=groomForSurface(look,body)
  const mismatch=groomMismatch(look,body),photo={...look.faceGroomPhoto},output={faceGroomPhoto:photo}
  if(photo.lengths)throw Error('Fit density on the original groom before applying per-root lengths.')
  if(mismatch&&(look.fiberRecipe?.version!==1||look.faceGroom?.length||photo.beardSites||photo.mustacheSites||
      photo.beard||photo.mustache||!fields.brow&&(photo.brow||photo.locks)))
    throw Error('Rebind the existing incompatible groom first, without transplanting per-triangle sites.')
  // Never reactivate suppressed photo edits by changing the signature.
  // Preserve the effective look on unknown skin even when rebinding here.
  if(mismatch){delete photo.brow;delete photo.locks}
  bindGroom(output,body)
  output.fiberSeed=look.fiberSeed
  const project=projector({positions:frame.positions,index:body.triangles},lab.front,lab.report.alignment[0])
  const summary={},ids={},beforeIds={}
  function measure(candidates,field){
    const obs=new Map()
    for(const c of candidates){
      const r=c.root??c,reading=project(r,field)
      if(reading?.confidence)obs.set(r.id,reading)
    }
    return obs
  }
  function save(layer,candidates,obs,before,after){
    if(!obs.size)throw Error('No registered observations for '+layer+'.')
    summary[layer]=summarize(candidates,obs,before,after)
    ids[layer]=after;beforeIds[layer]=before
  }
  if(fields.brow){
    const probe=binder(body,false,true).sample
    const mix=clamp(.5+.5*bodyFrameScore(body,frame))
    const style=browStyle(look,mix,(frame.head??frame.rest.head)?.brows)
    const candidates=browFollicles(style,body.anchor,probe),obs=measure(candidates,fields.brow)
    // Baking relative locks over a previous zero grid cannot restore a tail.
    // Move that grid's density into each lock. Leave its comb field intact.
    photo.locks=browFit(prior,candidates,obs)
    if(photo.brow)photo.brow=photo.brow.map(half=>half?.map((n,i)=>i%3?n:100)??null)
    save('brow',candidates,obs,activeBrow(prior,candidates,body.anchor),
      activeBrow({...look,...output},candidates,body.anchor))
  }
  if(fields.beard){
    const stock=plantFacialRoots(body),extended=plantFacialRoots(body,false,true).beard
    const base=new Map(stock.beard.map(r=>[r.id,r]))
    for(const layer of ['beard','mustache']){
      const candidates=layer==='beard'?extended:stock.mustache
      const obs=measure(candidates,fields.beard)
      const {controls,grid,sites}=lowerFit(prior,layer,candidates,obs,layer==='beard'?base:null)
      Object.assign(output,controls)
      photo[layer]=grid
      if(sites)photo[layer+'Sites']=sites
      else delete photo[layer+'Sites']
      const active=l=>{
        const roots=activeFacialRoots(body.anchor,fittedSites(l,layer)?candidates:stock[layer],l,layer)
        return [...roots.roots,...roots.shavedRoots].map(r=>r.id)
      }
      save(layer,candidates,obs,active(prior),active({...look,...output}))
    }
  }
  if(!normalizeGroomPhoto(photo))throw Error('Invalid or oversized photo field.')
  return {patch:output,summary,ids,beforeIds,mismatch}
}
