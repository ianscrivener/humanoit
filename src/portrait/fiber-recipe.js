// A follicle's ID depends on the original triangle ordinal and corner order.
// Hash those, never the UV splits, fitted positions, expression or skin maps.
// The welded face and body index buffer is immutable for an engine instance.
const signatures=new WeakMap()
const version=1
export function groomTopology({triangles}){
  let signature=signatures.get(triangles)
  if(signature)return signature
  let hash=2166136261,count=0
  for(let i=0;i<triangles.length;i+=3){
    const a=triangles[i],b=triangles[i+1],c=triangles[i+2]
    if(Math.max(a,b,c)>=24049)continue
    hash=Math.imul(hash^(i/3),16777619)
    hash=Math.imul(hash^a,16777619)
    hash=Math.imul(hash^b,16777619)
    hash=Math.imul(hash^c,16777619)
    count++
  }
  signature='welded-'+count+'-'+(hash>>>0).toString(16).padStart(8,'0')
  signatures.set(triangles,signature)
  return signature
}

export function readFiberRecipe(value){
  if(!Number.isSafeInteger(value?.version)||value.version<1||
    typeof value.topology!=='string'||!/^[a-z0-9._-]{1,80}$/i.test(value.topology))
    throw Error('Invalid facial hair recipe.')
  return {version:value.version,topology:value.topology}
}

// Spatial grids and brush paths survive reordering. These three tables
// instead address a specific follicle by its original generation order.
function staleSites({fiberRecipe:recipe,faceGroomPhoto:photo},topology){
  if(!photo?.lengths&&!photo?.beardSites&&!photo?.mustacheSites)return false
  // Legacy imports may contain fresh density sites before their initial
  // binding. Lengths were introduced with mandatory topology metadata.
  if(!recipe)return !!photo.lengths
  return recipe.version!==version||recipe.topology!==topology
}

export function groomMismatch(look,body){
  if(look.faceFidelity!==true)return ''
  if(!look.fiberRecipe&&!look.faceGroomPhoto?.lengths)return ''
  return mismatchOn(look,groomTopology(body))
}

function mismatchOn(look,current){
  const recipe=look.fiberRecipe
  if(staleSites(look,current))
    return 'The saved strand IDs do not match this mesh. Rebinding removes per-strand density and length maps.'
  if(!recipe)return ''
  if(recipe.version!==version)return 'This groom uses a different recipe version.'
  // The Petite rebuild preserves every oriented face. Strokes and photo
  // fields are spatial, so they still apply when follicle IDs change.
  const rebuilt=recipe.topology==='welded-48004-a981589c'&&current==='welded-48004-5fb2645c'
  if(recipe.topology!==current&&!rebuilt)return 'This groom was made on a different face mesh.'
  return ''
}

// A spatial-only donor can carry an older compatible topology while the
// other source has current site IDs. Neither input owns the merged recipe.
export function mergedGroomRecipe(sources,topology){
  for(const source of sources){
    const error=mismatchOn(source,topology)
    if(error)throw Error(error)
  }
  return {version,topology}
}

// Use the global cut on a different mesh. Keep all spatial edits in the
// document until the artist can inspect their fit on the new surface.
export function groomForSurface(look,body){
  return groomMismatch(look,body)?{...look,faceGroom:undefined,faceGroomPhoto:undefined}:look
}

export function bindGroom(look,body,{discardStaleSites=false}={}){
  const topology=groomTopology(body)
  if(staleSites(look,topology)){
    // Passive binding must leave the original recipe intact and paused.
    if(!discardStaleSites)return
    // Never rewrite the signature while retaining foreign indices. Make a
    // new object so Undo and other copies keep the original authored data.
    const photo={...look.faceGroomPhoto}
    delete photo.lengths
    delete photo.beardSites
    delete photo.mustacheSites
    if(Object.keys(photo).length)look.faceGroomPhoto=photo
    else delete look.faceGroomPhoto
  }
  look.fiberRecipe={version,topology}
  look.fiberSeed??=0
}

const groomKey=/^(?:brow|beard|mustache|fuzz|faceGroom|creatorLashes|fiberSeed)/
function changed(a,b,pattern){
  return Object.keys({...a,...b}).some(key=>{
    if(!pattern.test(key)||a?.[key]===b?.[key])return false
    return JSON.stringify(a?.[key])!==JSON.stringify(b?.[key])
  })
}

// Called once at gesture commit, never on opening, saving or rendering.
// Legacy projects keep their exact sparse recipe until an actual hair edit.
export function recordGroomEdit(state,previous,body){
  const {look,head}=state
  if(look.faceFidelity!==true||look.fiberRecipe||previous.look.fiberRecipe)return
  if(head?.lashes!==previous.head?.lashes||changed(look,previous.look,groomKey)||
    ['left','right'].some(side=>changed(head?.anatomy?.[side],previous.head?.anatomy?.[side],/^hair/))){
    bindGroom(look,body)
  }
}
