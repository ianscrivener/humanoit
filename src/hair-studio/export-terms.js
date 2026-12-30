import {preference} from '../app/preferences.js'
import {libraryItems} from '../../services/content-catalog.mjs'
import {createExportNotice} from '../epic/export-terms.js'

const researchNotice=[
  'Portrait hair generated with SAFE-Hair. Internal noncommercial research only.',
  'Fitted strands may retain source data. Do not redistribute USC-HairSalon data or templates.',
  'USC-HairSalon · Liwen Hu, Chongyang Ma, Linjie Luo and Hao Li',
  'Single-View Hair Modeling Using a Hairstyle Database (2015)',
  'https://huliwenkidkid.github.io/liwenhu.github.io/',
  'https://huggingface.co/WANGAndyYucheng/SAFE-Hair',
  'https://huggingface.co/jonathandinu/face-parsing#license-and-citation'
].join('\n')

const confirmResearch=createExportNotice('humanoit.export.safe-hair.v1','Portrait hair terms',`
  <p>This hairstyle uses SAFE-Hair. Its <a href="./licenses/SAFE-Hair.txt" target="_blank" rel="noopener">model and reference data terms</a>
  limit use to internal, noncommercial research.</p>
  <p>Fitted strands can retain source data. Do not redistribute USC-HairSalon data or the reference template.</p>
  <p>By selecting “I agree and download”, I agree to these terms for this and subsequent portrait hair exports in this tab.</p>`)

// Sampled strands keep the portrait terms by default. authorHair marks the
// cuts it builds from written lock recipes, which use no scanned hair data.
export const authored='authored'
export function researchHair(groom,asset,assetId){
  if(groom?.source===authored)return false
  return groom?.cut==='custom'&&!original.has(assetId)&&!!(groom.strandOnly||asset?.strandOnly||asset?.follicleIds)
}

// Neutral exports switch even a wireframe viewport back to Studio. Inspect
// the exported look before building the rig, independent of preview shading.
export function exportGroom(look,studio,kind){
  if(kind==='assembly')return look.groom
  if(kind==='glb'||kind==='obj')return studio?.root.visible?look.groom:null
  if(!['animation','game','vrm','voice'].includes(kind))return null
  const covered=look.clothing!==false&&look.head&&look.head!=='none'
  return look.hair==='studio'&&look.showHair!==false&&!covered?look.groom:null
}

// Strand-only is a storage format. Only a content-addressed asset from
// the approved catalog can override the default portrait terms.
const original=new Map(libraryItems.filter(item=>item.kind==='hairstyle'&&item.strandSha256)
  .map(item=>[item.strandSha256,item.title]))
function sourceTerms(groom,asset,assetId){
  if(!groom)return
  if(groom.cut==='custom'&&original.has(assetId))
    return {confirm:()=>true,notice:original.get(assetId)+' · Humanoit Content Library\nhttps://humanoit.dev/licenses/index.html#library'}
  if(researchHair(groom,asset,assetId))
    return {confirm:confirmResearch,notice:researchNotice}
}

export function hairExportConsent(groom,asset,assetId){
  if(!researchHair(groom,asset,assetId)||preference('hideResearchHair'))return null
  return confirmResearch
}

export async function confirmHairExport(groom,asset,assetId){
  if(researchHair(groom,asset,assetId)&&preference('hideResearchHair'))
    throw Error('This project uses research-only hair. Remove or replace the hairstyle, or review Settings → Export → Asset use.')
  return sourceTerms(groom,asset,assetId)?.confirm()??true
}

export function includeHairNotice(files,groom,asset,assetId){
  const notice=sourceTerms(groom,asset,assetId)?.notice
  if(notice)files['TERMS.txt']=new TextEncoder().encode(notice)
}
