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

export function groomMismatch(look,body){
  const recipe=look.fiberRecipe
  if(look.faceFidelity!==true||!recipe)return ''
  if(recipe.version!==version)return 'This groom uses a different recipe version.'
  if(recipe.topology!==groomTopology(body))return 'This groom was made on a different face mesh.'
  return ''
}

// Use the global cut on a different mesh. Keep all spatial edits in the
// document until the artist can inspect their fit on the new surface.
export function groomForSurface(look,body){
  return groomMismatch(look,body)?{...look,faceGroom:undefined,faceGroomPhoto:undefined}:look
}

export function bindGroom(look,body){
  look.fiberRecipe={version,topology:groomTopology(body)}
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
