import {translate} from '../app/i18n/engine.js'
import {attr,button,div,h,info,span,titleRow,tool} from '../app/ui.js'
import {nightLooks} from '../content/night.js'
import {makeLook} from './atelier.js'
import {thumbnail} from '../app/photo.js'
import {listOutfits,removeOutfit,saveOutfit} from '../app/storage.js'
import {changeTop,outfitName,wearOutfit} from './outfits.js'

async function remember(ctx){
  const {wardrobe,hairHistoryId,look}=ctx.s
  if(!hairHistoryId||!outfitName(wardrobe)||look.clothing===false)return
  try{
    const thumb=ctx.clothing.committed(()=>thumbnail(ctx))
    await saveOutfit(wardrobe,thumb,hairHistoryId)
  }catch{ctx.notify('Could not update recent outfits.',true)}
}
export function switchTop(ctx,id){
  remember(ctx)
  ctx.edit(s=>{
    changeTop(s.wardrobe,id)
    s.look.clothing=true
    s.look.shade='studio'
    ctx.clothing.showOutfit()
  },'commit',{panel:true})
}

function card(label,thumb,apply,action='Wear outfit'){
  const image=attr(h('img'),{src:thumb,alt:''})
  const pick=attr(button('',apply,'','outfit-card',label),{'aria-label':action+' · '+label})
  pick.append(image,span('',label))
  return pick
}
function applyOutfit(ctx,data){
  const ui=ctx.clothing
  if(!ui.confirmReplace())return
  remember(ctx)
  let restoreTests,next
  ctx.edit(s=>{
    wearOutfit(s,data)
    // A recent look may reuse the same garment IDs. Drop the old test
    // only after the replacement has passed validation.
    next=s.wardrobe
    restoreTests=ui.clearTests()
    ui.showOutfit()
  },'commit',{panel:true})
  if(restoreTests&&next!==ctx.s.wardrobe){
    restoreTests()
    ctx.draw(false,false,true)
    ctx.repaint()
  }
}
export function featuredLooks(ctx){
  const looks=nightLooks.map(look=>{
    let next
    const recipe=()=>next??=makeLook(look,ctx.runtime.root)
    const pick=card(look.name,'./thumbs/garments/look-'+look.ref+'.webp',()=>applyOutfit(ctx,recipe()))
    return ctx.clothing.prepareCard(pick,recipe)
  })
  return div('stack',titleRow('After Hours',span('hint',looks.length+' outfits')),
    div('featured-looks',looks),info('Wearing an outfit replaces all clothing layers.'))
}
export function outfitLibrary(ctx){
  const ui=ctx.clothing,scope=ctx.s.hairHistoryId
  const current=ctx.s.wardrobe
  const recent=div('outfit-grid'),saved=div('outfit-grid')
  const history=div('stack',titleRow('Recent outfits',span('hint','This project')),recent)
  history.hidden=true
  function tile(row,project){
    const box=div('outfit-tile',card(row.name,row.thumb,()=>applyOutfit(ctx,row.data)))
    const remove=tool('Trash2','Remove '+row.name+' from '+(project?'recent outfits':'library'),async()=>{
      if(!window.confirm(translate('Remove “'+row.name+'” from '+(project?'recent outfits':'the library')+'? Saved projects keep their copies.')))return
      try{
        await removeOutfit(row,project?scope:null)
        box.remove()
        history.hidden=!recent.childElementCount
      }catch(e){ctx.error(e)}
    },'outfit-remove')
    box.append(remove)
    return box
  }
  const save=button('Save outfit to library',()=>{
    const {main,close}=ctx.modal('Save outfit to library')
    const name=attr(h('input','hair-name'),{'aria-label':'Outfit name',maxlength:64})
    name.value=outfitName(current)
    const submit=button('Save outfit',async()=>{
      if(!name.value.trim())return name.focus()
      submit.disabled=true
      try{
        const thumb=ui.committed(()=>thumbnail(ctx))
        const row=await saveOutfit(current,thumb,null,name.value)
        close()
        if(saved.isConnected)saved.prepend(tile(row,false))
        ctx.notify('Saved '+row.name+' for all projects in this browser.')
      }catch(e){ctx.error(e)}
      finally{submit.disabled=false}
    },'Save','primary')
    name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit.click()}}
    const note='Includes hidden alternatives, materials, baked drapes and baked damage.'+
      (ui.hasDraft()?' Unbaked damage tests stay in the editor.':'')
    main.append(name,info(note),div('modal-bottom',button('Cancel',close,'','secondary'),submit))
    name.select()
  },'Save','secondary fill')
  save.disabled=!outfitName(current)||ctx.s.look.clothing===false
  listOutfits().then(rows=>{
    if(saved.isConnected)saved.prepend(...rows.map(row=>tile(row,false)))
  }).catch(e=>ctx.error(e))
  if(scope)listOutfits(scope).then(rows=>{
    if(!recent.isConnected||!rows.length)return
    recent.append(...rows.map(row=>tile(row,true)))
    history.hidden=false
  }).catch(e=>ctx.error(e))
  return div('stack outfit-library',titleRow('Saved outfits',span('hint','All projects')),save,
    info('Choosing an outfit replaces all current layers.'),saved,history)
}
