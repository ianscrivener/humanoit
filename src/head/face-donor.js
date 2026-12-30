// Keep only neutral shape controls. A source is a snapshot, so renaming or
// removing a personal preset cannot change a previously blended character.
const shapeKeys=['preset','values','symmetry','transforms','edits','added','removed','pairedLayout','pins',
  'bounds','threshold','regularization','stabilize','anatomy','precision','wrap','smoothing','localSmoothing',
  'detailScale','globalDelta','neckInfluence']
const stepKeys=['symmetry','blendMode','blendModes','blendSides','creatorBlend','regionEdits','strokes','resetNeck']
const finishKeys=['anatomy','precision','wrap','smoothing','localSmoothing']
const pick=(value,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,structuredClone(value[k])]))
export const maxDonorLayers=64

// The recipient's finishing tools stay editable after Apply. Remember their
// starting values once, even when many sources share a dense brush layer.
export function prepareDonor(item,h,restart=false){
  if(!item.recipe||!restart&&Object.hasOwn(item,'receiver'))return item
  if(!finishKeys.some(key=>h[key]))return {...item,receiver:null}
  const snapshot=pick(h,finishKeys)
  if(snapshot.smoothing||snapshot.localSmoothing)Object.assign(snapshot,pick(h,['symmetry','pins','added','removed','pairedLayout']))
  const key=JSON.stringify(snapshot),list=h.blendFinishes??=[]
  let receiver=list.findIndex(value=>JSON.stringify(value)===key)
  if(receiver<0)receiver=list.push(snapshot)-1
  return {...item,receiver}
}

export function donorRecipe(item,h){
  if(item.receiver==null)return item.recipe
  const receiver=h.blendFinishes?.[item.receiver]
  if(!Number.isInteger(item.receiver)||!receiver)throw Error('Missing face blend snapshot.')
  return [...item.recipe.slice(0,-1),{...item.recipe.at(-1),receiver}]
}

export function pruneFinishes(h){
  if(!h.blendFinishes)return
  const list=[],indices=new Map()
  for(const step of [...h.appliedBlends||[],h])for(const rows of Object.values(step.blend||{})){
    for(const row of Array.isArray(rows)?rows:[rows]){
      if(!row?.recipe||row.receiver==null)continue
      if(!indices.has(row.receiver))indices.set(row.receiver,list.push(h.blendFinishes[row.receiver])-1)
      row.receiver=indices.get(row.receiver)
    }
  }
  if(list.length)h.blendFinishes=list
  else delete h.blendFinishes
}

// References always point to an earlier entry. This also bounds document
// nesting for a saved face which itself contains an applied blend.
export function faceDonor({id,name,head},weight=.4){
  const recipe=[],entries=new Map()
  function append(settings,parents=[]){
    if(!settings?.preset||settings.preset.startsWith('dna:'))throw Error('Choose a face preset without external attachments.')
    function source(item){
      const row=pick(item,['preset','weight','volumeWeight'])
      if(item.recipe){
        if(!Array.isArray(item.recipe)||!item.recipe.length)throw Error('Invalid face donor.')
        const indices=[]
        for(const child of donorRecipe(item,head))indices.push(append(child,indices))
        row.sourceIndex=indices.at(-1)
      }else if(item.sourceIndex!=null){
        row.sourceIndex=parents[item.sourceIndex]
        if(row.sourceIndex==null)throw Error('Invalid face donor reference.')
      }else if(item.settings){
        row.sourceIndex=append({preset:'neutral',...item.settings})
      }else if(item.preset?.startsWith('dna:')){
        throw Error('Choose a face preset without external attachments.')
      }
      return row
    }
    function step(op){
      const result=pick(op,stepKeys)
      if(op.blend)result.blend=Object.fromEntries(Object.entries(op.blend).map(([region,values])=>
        [region,(Array.isArray(values)?values:[values]).map(source)]))
      return result
    }
    const row={...pick(settings,shapeKeys),...step(settings)}
    if(settings!==head&&settings.receiver)row.receiver=pick(settings.receiver,[...finishKeys,'symmetry','pins','added','removed','pairedLayout'])
    if(settings.appliedBlends?.length)row.appliedBlends=settings.appliedBlends.map(step)
    // The same saved source may have been used in many different regions.
    const key=JSON.stringify(row)
    if(entries.has(key))return entries.get(key)
    if(recipe.length>=maxDonorLayers)throw Error('This face combines too many nested sources. Choose a simpler preset.')
    entries.set(key,recipe.length)
    recipe.push(row)
    return recipe.length-1
  }
  append(head)
  return {preset:'saved:'+id,label:name,weight,recipe}
}
