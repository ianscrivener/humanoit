// The clothing of an imported character: every garment is fitted to the open
// MetaHuman and they are all worn in one Undo step. A garment which cannot be
// had costs only itself.
import {Vector3} from 'three'
import {fitClothingInWorker} from './metahuman-clothing-fit.js'
import {clothingName} from './metahuman-import.js'
import {resetPoint} from './reset.js'
import {addGarment,createWardrobe} from '../clothing/wardrobe.js'
import {checkWardrobeSize} from '../clothing/wardrobe-size.js'
import {checkStoredMaps} from '../clothing/stored-maps.js'
import {encodeWearer,readWearer} from '../clothing/garment-wearer.js'
import {base64,faceNormals,tree} from '../metahuman/clothing-mask.js'
import {fingerprint} from '../state/source.js'

const runtime={
  fit:fitClothingInWorker,
  // The layout in which the body maps of Unreal are drawn.
  template:async()=>(await import('../character/migrate-paint.js')).sourceTemplate(),
  save:async(...args)=>(await import('./storage.js')).saveAsset(...args)
}
// The maps of the author carry the look, so the material adds nothing to them.
const importedFinish={shader:'woven',color:'#ffffff',roughness:1,mapScale:1,rotation:0,metalness:0,
  weaveContrast:0,weaveNormalStrength:0,wrinkleStrength:0,tensionMode:false}

const skipped='The clothing was skipped.'
// An error whose message is the whole reason of a row.
const plain=message=>Object.assign(Error(message),{plain:true})
const failed=e=>e?.plain?e.message:('The garment could not be worn: '+(e?.message??e)).slice(0,300)
const changed=()=>plain('The open project changed.')

// A row of the summary. Its reason is a constant text, for translation.
const row=(part,use,reason,deviation)=>({part,read:'read',use,reason,...deviation&&{deviation}})
// The row of an item which is not worn.
const unworn=({item,clothing,reason},why)=>
  ({part:clothingName(item),read:clothing?'read':'unread',use:'not-applied',reason:reason??why})

const same=(a,b)=>a?.length===b.length&&b.every((v,i)=>a[i]===v)
// A macrotask, so that the page can draw and take a click.
const breathe=()=>new Promise(resolve=>setTimeout(resolve))

// The fit mirrors the garment, so its winding is judged against the skin, which
// is wound outward.
function turnOutward(points,triangles,rest,skin){
  const body=tree(rest,skin),cloth=faceNormals(points,triangles,1),under=faceNormals(rest,skin,1)
  const count=triangles.length/3,centre=new Vector3(),corner=new Vector3(),out=new Vector3(),normal=new Vector3()
  let vote=0
  for(let f=0,step=Math.max(1,Math.floor(count/2000));f<count;f+=step){
    centre.set(0,0,0)
    for(let k=0;k<3;k++)centre.add(corner.fromArray(points,3*triangles[3*f+k]))
    const hit=body.closestPointToPoint(centre.divideScalar(3))
    vote+=cloth(f,out).dot(under(hit.faceIndex,normal))
  }
  if(vote<0)for(let i=0;i<triangles.length;i+=3)[triangles[i+1],triangles[i+2]]=[triangles[i+2],triangles[i+1]]
  return triangles
}

// The triangles which the reader of project geometry accepts: the same test on
// millimetres and the same limit as in clothing/project-geometry.js.
function withArea(positions,indices){
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),kept=[]
  for(let i=0;i<indices.length;i+=3){
    a.fromArray(positions,3*indices[i])
    b.fromArray(positions,3*indices[i+1]).sub(a)
    c.fromArray(positions,3*indices[i+2]).sub(a)
    if(!(b.cross(c).lengthSq()<1e-12))kept.push(indices[i],indices[i+1],indices[i+2])
  }
  return kept
}

// Geometry version 3: millimetres, and UV with the origin at the bottom left.
// Triangles without area go, with the vertices which only they used.
function geometryOf(garment,{positions,skin,mask},indices){
  const points=Array.from(positions,v=>1000*v)
  // The limit of project geometry, told in words of the garment.
  if(!points.every(v=>Math.abs(v)<=2000))throw Error('it reaches more than 2 m from the floor origin.')
  const kept=withArea(points,indices)
  if(!kept.length)throw Error('The fitted garment has no triangles with an area.')
  const used=new Uint8Array(points.length/3)
  for(const v of kept)used[v]=1
  const from=[],to=new Uint32Array(used.length)
  used.forEach((on,v)=>{if(on)to[v]=from.push(v)-1})
  const take=(array,size)=>from.flatMap(v=>Array.from({length:size},(_,k)=>array[size*v+k]))
  const vertices=new Map()
  const meshVertex=Uint32Array.from(take(garment.meshVertex,1),id=>{
    if(!vertices.has(id))vertices.set(id,vertices.size)
    return vertices.get(id)
  })
  const {influences}=skin
  return {dropped:(indices.length-kept.length)/3,geometry:{version:3,parts:[{region:'cloth',
    indices:kept.map(v=>to[v]),
    positions:take(points,3),
    uv:take(garment.uv,2).map((v,i)=>1000*(i%2?1-v:v))}],
    skin:{version:1,joints:skin.joints,bindJoints:skin.bindJoints,influences,
      indices:base64(Uint16Array.from(take(skin.indices,influences))),
      weights:base64(Uint16Array.from(take(skin.weights,influences),w=>Math.round(65535*w))),
      meshVertex:base64(meshVertex),...mask.hidden&&{hidden:mask.hidden}}}}
}

// One garment: the options of its item, its maps by the hash under which they
// are to be stored, and its rows. Nothing is stored here.
async function dress(ctx,{item,clothing},{wearer,template,signal,check,onProgress,tools}){
  const own=wearer()
  const fitted=await tools.fit(clothing,{body:ctx.body,model:ctx.model,settings:ctx.s,signal,onProgress,check,template})
  check()
  onProgress('Building the garment…')
  await breathe()
  check()
  const {garment}=clothing,{mask,category}=fitted
  const indices=turnOutward(fitted.positions,Array.from(garment.triangles),ctx.model.restPositions,ctx.body.triangles)
  const {geometry,dropped}=geometryOf(garment,fitted,indices)

  const name=clothingName(item)
  const part=rest=>[name,rest].filter(Boolean).join(' · ')
  const rows=clothing.report.map(line=>({...line,part:part(line.part.replace(/^outfit ?/,''))}))
  const note=(rest,use,reason,deviation)=>rows.push(row(part(rest),use,reason,deviation))
  if(dropped)note('triangles','not-applied','Triangles without area were left out.',String(dropped))
  if(mask.empty)note('hidden skin','not-applied','No skin could be hidden under the garment.')
  else if(mask.restored)note('hidden skin','applied','Some covered skin stays visible to avoid holes.')
  if(clothing.material.twoSided===false)note('two sided','not-applied','The cloth is drawn from both sides.')

  const maps=new Map(),material={...importedFinish}
  const keep=async({bytes})=>{
    const id=await fingerprint(bytes)
    check()
    maps.set(id,bytes)
    return 'asset:'+id
  }
  const {baseColor,normal,orm}=clothing.maps
  if(baseColor)material.colorMap=await keep(baseColor)
  if(normal)material.normalMap=await keep(normal)
  if(orm){
    material.roughnessMap=material.occlusionMap=await keep(orm)+':orm'
    note('metalness','not-applied','The metalness of the ORM map is not applied.')
  }
  const coverage=category!=='none'&&{baseCoverage:category}
  return {maps,rows,options:{name:name.slice(0,80)||'Clothing',geometry:{...geometry,wearer:own},
    author:{material,...coverage},regions:{whole:{material},cloth:{material}},...coverage}}
}

// items: the garmentItems of the package. start: the project which is to wear
// them, taken by the caller while it is open. read(onProgress) resolves with
// {garments}, what readCharacterClothing gives for them. signal: the user skips
// the clothing. onApply is called when it is too late for that. Resolves with
// {rows,used}: the rows of the summary and the entries of the package which were
// read. It never rejects.
export async function addMetaHumanClothing(ctx,items,{start=ctx.s,read,signal=new AbortController().signal,onProgress,onApply,deps}={}){
  const tools={...runtime,...deps}
  let list=items,made
  const none=why=>({rows:list.map(item=>unworn(item,why)),used:[]})
  let out=none(failed(Error('Another task is running.')))
  // The task keeps the editor as it is while the garments are fitted.
  await ctx.task('Adding clothing…',async()=>{
    try{
      const body=ctx.body,rest=Float32Array.from(ctx.model.restPositions)
      const check=()=>{
        signal.throwIfAborted()
        if(ctx.s!==start||ctx.body!==body||!same(ctx.model?.restPositions,rest))throw changed()
      }
      check()
      onProgress?.('Reading the clothing…')
      let garments
      try{({garments}=await read(n=>{if(n)onProgress?.('Preparing clothing map '+n+'…')}))}
      catch(e){
        check()
        throw plain(e.message)
      }
      check()
      list=garments
      // Without the layout the map of an author cannot be carried over, and the
      // hidden skin is found from the shapes.
      const template=list.some(entry=>entry.clothing?.bodyMask)?
        await tools.template().catch(e=>console.error(e)):null
      check()
      // The body of the open character, by the rules of a reopened project: one
      // which they refuse costs the clothing and never the project.
      let record
      const wearer=()=>record??=readWearer(encodeWearer({positions:ctx.model.restPositions,
        joints:ctx.model.restJoints,rotations:ctx.model.restRotations}))
      let wardrobe=start.wardrobe??createWardrobe(),maps=new Map()
      const rows=[],worn=[],used=new Set()
      for(const [i,entry] of list.entries()){
        if(!entry.clothing){
          rows.push([unworn(entry)])
          continue
        }
        for(const file of entry.used)used.add(file)
        try{
          const garment=await dress(ctx,entry,{wearer,template,signal,check,tools,
            onProgress:text=>onProgress?.('Garment '+(i+1)+' of '+list.length+': '+text)})
          // Tried on copies, so that a garment above a limit leaves no trace.
          const next={...wardrobe,items:wardrobe.items.slice()}
          addGarment(next,'projectGarment',garment.options)
          checkWardrobeSize(next)
          const held=new Map([...maps,...garment.maps])
          checkStoredMaps(held,next)
          wardrobe=next
          maps=held
          worn.push(i)
          rows.push(garment.rows)
        }catch(e){
          check()
          rows.push([unworn(entry,failed(e))])
        }
      }
      if(worn.length){
        onProgress?.('Adding the clothing…')
        onApply?.()
        // Stored last, so that a garment which is not worn leaves nothing.
        for(const bytes of maps.values()){
          try{await tools.save(bytes,'garment-map.png')}
          catch{
            check()
            throw plain('Could not store the garment maps. Check browser storage space.')
          }
          check()
        }
      }
      made={wardrobe,rows,worn,used}
    }catch(e){out=none(signal.aborted?skipped:failed(e))}
  })
  if(!made)return out
  const {wardrobe,rows,worn,used}=made
  if(worn.length){
    if(ctx.s!==start)return none(failed(changed()))
    // edit does nothing while a task runs, so it follows the task.
    ctx.edit(s=>{
      s.wardrobe=wardrobe
      s.look.clothing=true
      s.look.shade='studio'
    },'commit',{panel:true})
    // The editor catches its own failures and puts the project back.
    if(ctx.s===start&&ctx.s.wardrobe===wardrobe){
      // Reset returns to the character with its clothing. The recovery copy of
      // the edit was made with the old reset point.
      ctx.origin.state=resetPoint(ctx.s).state
      ctx.files.recovery.changed()
    }else for(const i of worn)rows[i]=[unworn(list[i],failed(Error('Could not wear this garment.')))]
  }
  return {rows:rows.flat(),used:[...used]}
}
