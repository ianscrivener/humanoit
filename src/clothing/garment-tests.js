import {translate} from '../app/i18n/engine.js'
import {checkWardrobeSize} from '../app/storage.js'
import {damageRegions} from './definitions.js'
import {committedMarks,createDamageTest,damageRecord} from './damage-test.js'
import {normalizeDamageBake} from './damage-record.js'

// Selection, history and job lifetimes are editor concerns. No runtime or
// reference to a DOM node is retained in an item or in its compact marks.
export function garmentTests(ctx,{records,selected,canInteract,dragging,redraw}){
  const tests=new Map()
  function session(item){
    if(!damageRegions(item).length)return
    let test=tests.get(item.id)
    if(!test){
      test=createDamageTest()
      test.onRupture=ok=>ctx.notify(ok?'Knit opened · grip released':'Cannot add another opening here.',!ok)
      tests.set(item.id,test)
    }
    return test
  }
  function affected(target){
    return [...tests].filter(([id,test])=>{
      if(typeof target==='string')return id===target
      if(!target)return true
      const next=target.items?.find(item=>item.id===id)
      return !next||!damageRegions(next).length||!test.compatible(next)
    })
  }
  function hasDraft(target){return affected(target).some(([,test])=>test.dirty)}
  function confirmReplace(target){
    return !hasDraft(target)||window.confirm(translate('Discard unbaked damage changes? Cancel to keep editing or bake them first.'))
  }
  function clearTests(target){
    const removed=affected(target)
    for(const [id] of removed)tests.delete(id)
    return ()=>{for(const [id,test] of removed)tests.set(id,test)}
  }
  function damageStatus(id=selected()?.id){
    const item=ctx.s.wardrobe?.items.find(i=>i.id===id),instance=records.get(id)?.instance
    const test=tests.get(id),dirty=!!test?.dirty
    const saved=committedMarks(item),marks=test?.marks??saved
    const openings=marks.filter(m=>m.kind==='opening').length
    const active=!!(instance?.pulling||instance?.pinCount||dragging())
    const busy=!canInteract()||!!ctx.pending||!item?.visible||!instance?.group.visible
    const valid=!!item&&!instance?.suspended&&(!test||test.compatible(item))
    const inactive=instance?.inactiveMarks?.length??0
    const playing=!!ctx.motion?.clothing
    const blockedReason=playing?(busy?'Preparing motion…':'Stop playback to bake damage or restore the intact knit.'):
      busy?'Return to an editable pose with the garment visible.':
      !valid?'This test no longer fits. Restore the cut or reset the test.':
      active?'Release the grip and pins and let the fabric settle.':
      inactive?inactive+' marks outside the current cut are preserved.':''
    return {dirty,openings,pins:instance?.pinCount??0,runs:marks.length-openings,baked:saved.length,busy,active,valid,inactive,blockedReason,
      canBake:!playing&&!busy&&!active&&valid&&dirty,canReset:!busy&&(active||dirty),
      canRestore:!playing&&!busy&&!active&&!dirty&&!!saved.length}
  }
  function publish(restore){
    const item=selected(),status=damageStatus()
    if(!(restore?status.canRestore:status.canBake))return
    const id=item.id,test=tests.get(id),revision=test?.revision
    const prior=item.damageBake,project=ctx.s
    try{
      const next=restore?undefined:normalizeDamageBake(damageRecord(test.marks))
      const wardrobe=project.wardrobe
      checkWardrobeSize({...wardrobe,items:wardrobe.items.map(i=>i===item?{...item,damageBake:next}:i)})
      // Switch the contact source before the synchronous editor draw. If the
      // transaction aborts, restore the draft independently of history.
      if(ctx.s!==project||item!==selected()||test?.revision!==revision||prior!==item.damageBake)return
      tests.delete(id)
      const instance=records.get(id)?.instance
      instance?.useTest(null)
      ctx.edit(()=>{
        if(next)item.damageBake=next
        else delete item.damageBake
      },'commit',{panel:true})
      if(project!==ctx.s||item!==selected()||item.damageBake!==next){
        if(test)tests.set(id,test)
        redraw()
        return
      }
      ctx.notify(restore?'Restored intact knit':next?'Damage baked to '+item.name:'Repairs baked to '+item.name)
    }catch(error){
      if(test&&project===ctx.s&&item.damageBake===prior)tests.set(id,test)
      ctx.error(error)
    }
  }
  return {session,hasDraft,confirmReplace,clearTests,damageStatus,
    bakeDamage:()=>publish(false),restoreIntact:()=>publish(true)}
}
