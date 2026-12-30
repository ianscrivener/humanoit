import {lipLibrary} from './library.js'
import {button,component,div,download,info,picker,section,titleRow} from '../app/ui.js'
import {accents} from '../portrait/accents.js'
import {appearanceControls} from '../portrait/complexion.js'

export async function fitPhoto(ctx,fromFront=false){
  const original=ctx.s
  try{
    const {openLipDialog}=await import('./dialog.js')
    if(ctx.s===original&&!document.querySelector('dialog[open]'))openLipDialog(ctx,fromFront)
  }catch(e){ctx.error(e)}
}

export function lipTools(ctx){
  const map=ctx.s.look.lipMap
  const generated=map?.startsWith('lip1:generated:')
  const exportMaps=async()=>{
    try{
      const {exportLipMaps}=await import('./export.js')
      // These maps contain the procedural surface or the user's fitted photo.
      await download(await exportLipMaps(ctx.s.look),'Lip surface.zip','application/zip',{covered:false})
    }catch(e){ctx.error(e)}
  }
  const remove=()=>ctx.edit(s=>{delete s.look.lipMap},'commit',{panel:true})
  return div('stack',
    button('Fit lips from photo',()=>fitPhoto(ctx),'ScanFace','primary fill'),
    map?div('stack',titleRow(generated?'Generated relief':'Photo relief',
      button('Export maps',exportMaps,'Download','link'),button('Remove',remove,'Trash2','link','Return to the built-in relief and retain the colors'))):
      ctx.s.look.faceFidelity===true?titleRow('Built-in relief',button('Export maps',exportMaps,'Download','link')):
      info('Fit a portrait or mouth crop locally. Optionally generate relief with Nano Banana.'),
    lipLibrary(ctx))
}

export function lipMaterialPanel(ctx){
  const visible=s=>{s.look.shade='studio'}
  const colors=['#be826b','#ae6f62','#af565f','#903b48','#9a2342','#932735','#793641','#744a46']
  const controls=[...appearanceControls,...accents.map(c=>({...c,min:0,max:100,step:1}))].filter(c=>c.group==='Lips'&&(c.id!=='lipWetness'||ctx.s.look.faceFidelity===true)&&(c.id!=='lipMapStrength'||ctx.s.look.lipMap))
  return section(ctx,'Lip surface',controls.map(c=>c.type==='color'?picker(ctx,c.id,c.label,colors,visible):
    component(ctx,c,s=>s.look,{onSet:visible})),!!ctx.s.look.lipMap)
}
