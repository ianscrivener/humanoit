import {CommandError} from './errors.js'
import {preference} from '../app/preferences.js'
import {saveAsset} from '../app/storage.js'
import {setHairStyle} from '../hair-studio/library.js'
import {authorHair,parseLockRecipe} from '../hair-studio/author.js'
import {lockFrames} from '../hair-studio/design/sections.js'
import {designHair,finishDesign} from '../hair-studio/design/fit.js'
import {encodeAsset} from '../hair-studio/import.js'
import {researchHair} from '../hair-studio/export-terms.js'
import {validateGroom} from '../hair-studio/curves.js'
import {fitShape} from '../hair-studio/fit-shape.js'
import {commitShape} from '../hair-studio/shape-stroke.js'
import {inspectLocks} from '../hair-studio/design/inspect.js'

const drafts=new WeakMap()
function snapshot(ctx){
  const {look,attachments}=ctx.s
  return JSON.stringify([ctx.saveId,look.hair,look.hairColor,look.showHair,look.head,look.groom,attachments.groom?.id,ctx.s.head])
}
function remember(ctx,design){
  const token=crypto.randomUUID()
  drafts.set(ctx,{token,design,s:ctx.s,body:ctx.body,key:snapshot(ctx)})
  return token
}
function verify(ctx,token,guard){
  guard()
  const record=drafts.get(ctx)
  if(!record||record.token!==token||record.s!==ctx.s||record.body!==ctx.body||record.key!==snapshot(ctx))
    throw new CommandError('Character or proposal changed. Inspect the current hair and propose again.')
  if(ctx.motion?.active||ctx.motion?.dynamic)throw new CommandError('Pause playback before fitting hair.')
  return record
}
export function cleanup(ctx){drafts.delete(ctx)}
function planError(error){
  if(/^Unknown curl group|^No curlable locks/.test(error.message))throw new CommandError(error.message)
  throw new CommandError('Invalid lock recipe. Check omissions, unique names, group count, root positions and path spacing.')
}
export async function run(ctx,name,args,{guard}){
  if(ctx.s.engine!=='epic')throw new CommandError('Use a MetaHuman character for Hair Studio.')
  if(name==='humanoit_measure_hair_guides'){
    const studio=ctx.stage.figure.studio
    const {look}=ctx.s
    if(look.hair!=='studio'||!look.groom?.strandOnly||!look.groom.lockGroups?.length||
        !studio?.root.visible||!studio.styled||!studio.base?.src||ctx.motion?.active||ctx.motion?.dynamic)
      throw new CommandError('Pause playback and show an applied strand design with named locks.')
    const groups=look.groom.lockGroups.filter(g=>!args.groups||args.groups.includes(g.name))
    if(args.groups&&args.groups.length!==groups.length)throw new CommandError('Use unique, exact group names.')
    return {locks:inspectLocks(studio,groups)}
  }
  if(name==='humanoit_design_hair'){
    let plan
    try{
      plan=designHair(args.design)
      // Check paths and frames now. Expand and validate all followers only
      // when applying the selected proposal, before any asset is saved.
      for(const lock of parseLockRecipe(plan.recipe).rows)lockFrames(lock)
    }catch(error){planError(error)}
    return {proposal:remember(ctx,args.design),groups:plan.recipe.locks.map(l=>l.name),
      controls:plan.controls,front:plan.front,profile:plan.profile,curls:plan.curls,warnings:plan.warnings,researchOnly:false}
  }
  if(name==='humanoit_apply_hair_design'){
    const {design}=verify(ctx,args.proposal,guard)
    if(!design)throw new CommandError('Create a new proposal before replacing the hairstyle.')
    let built
    try{built=authorHair(designHair(design).recipe)}catch(error){planError(error)}
    const {data,groom,color,name:title}=built
    finishDesign(groom,design)
    const item=await saveAsset(encodeAsset(data),title)
    verify(ctx,args.proposal,guard)
    const next=ctx.snapshot()
    setHairStyle(next,{groom,color,item,name:title})
    next.look.head=ctx.s.look.head
    cleanup(ctx)
    const ok=await ctx.task('Fitting hair…',()=>ctx.replace(next,{fit:false,keep:true,id:ctx.saveId}))
    if(!ok)throw new CommandError('The editor could not apply the hairstyle. Inspect the current document.')
  }else if(name==='humanoit_fit_hair_groups'){
    const record=verify(ctx,args.revision,guard)
    const studio=ctx.stage.figure.studio
    if(record.design||!studio.root.visible||!studio.styled||!ctx.s.look.groom?.strandOnly)
      throw new CommandError('Use the revision returned after applying a visible hair design.')
    if(preference('hideResearchHair')&&researchHair(ctx.s.look.groom,studio.asset,studio.assetId))
      throw new CommandError('Research-only hair is hidden. Use a parametric design or a cleared library style.')
    const groom=structuredClone(ctx.s.look.groom)
    const guideFilter=args.groups&&new Set()
    for(const group of args.groups??[]){
      const selected=groom.lockGroups.find(g=>g.name===group)
      if(!selected)throw new CommandError('Unknown hair group. Use exact names from the applied design.')
      for(const id of selected.guides)guideFilter.add(id)
    }
    const stroke=fitShape(studio.styled,args.adjust,{guideFilter})
    if(!stroke)throw new CommandError('No guide movement. Check the selection and adjustment.')
    commitShape(groom,stroke)
    validateGroom(groom,true)
    ctx.edit(s=>{s.look.groom=groom},'commit',{panel:true})
    if(ctx.s.look.groom!==groom)throw new CommandError('Could not commit the guide edit.')
  }else throw new CommandError('Unknown hairstyle command.')
  const {groom}=ctx.s.look,studio=ctx.stage.figure.studio
  return {revision:remember(ctx),groups:groom.lockGroups.map(g=>g.name),
    researchOnly:researchHair(groom,studio.asset,studio.assetId??ctx.s.attachments.groom?.id),visible:!!studio.root.visible}
}
