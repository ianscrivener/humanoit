// The live preview and stored motion must agree on which cuts can touch
// the portrait. Imported geometry may include a hood or a mask.
export const usesPortrait=items=>items.some(item=>['custom','sunveil','glasses','beanie','projectGarment'].includes(item.type))

// Standing and streamed playback rebind stocking materials from the current
// wardrobe. Keep other streamed garments conservative, including their drapes.
// The veil bakes dye into vertex colours and the ribbon bakes opacity into shadows.
export function motionOutfit(items,template){
  const streamed=template==='Sitting'||template==='Take'||template==='Footsie'
  return items.map(item=>{
    // Studio one-piece visibility is evaluated from the live preview items.
    if(item.baseCoverage){
      item={...item}
      delete item.baseCoverage
    }
    if(item.type==='sandTop')item={...item,cutVersion:'measured-chest-1'}
    const stocking=item.type==='stocking'
    if(!item.regions||item.type==='sunveil'||streamed&&!stocking)return item
    const {name,region,regions,drape,authoredDrape,...cut}=item
    // These knobs govern future pulls. Retain damageBake, even for a
    // partial run, because its vertex mask is captured in the layout.
    if(stocking)delete cut.damageProfile
    // A valid automatic settle is derived from the same cut and pose.
    // Its availability depends on how soon Dynamic was clicked. Manual
    // drapes (including pinned adjustments) always belong to the key.
    const saved=Object.hasOwn(item,'authoredDrape')?authoredDrape:drape
    const pleated=item.pattern?.pleats&&item.pattern.panels.every(p=>p.points.length===6)
    if(saved&&!pleated)cut.drape=saved
    cut.regions=Object.fromEntries(Object.entries(regions).map(([id,entry])=>{
      const {name,material,...settings}=entry
      if(stocking&&settings.damage){
        const {enabled,threshold,rate,hold,...other}=settings.damage
        if(Object.keys(other).length)settings.damage=other
        else delete settings.damage
      }
      if(item.type==='ribbon')settings.opacity=material?.opacity
      return [id,settings]
    }))
    return cut
  })
}

// Only these parameters are consumed after joining section workers. Keep
// thickness (other layers can touch it), the cut, pins and elastic pressure.
// An unknown setting remains a dependency by default.
export function beforePatternSolve(items){
  return items.map(item=>{
    if(!item.pattern||!item.regions)return item
    const pattern={...item.pattern}
    if(pattern.pleats){
      const {hem,press,stitch,...cut}=pattern.pleats
      pattern.pleats=cut
    }
    const regions=Object.fromEntries(Object.entries(item.regions).map(([id,region])=>{
      const {bend,weight,warp,weft,shear,damping,...physical}=region.physical??{}
      return [id,{...region,physical}]
    }))
    const {drape,...base}=item
    return {...base,pattern,regions}
  })
}
