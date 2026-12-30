import fs from 'node:fs'
import {createHash} from 'node:crypto'

// Read the exact curves the editor generated, including local brush overrides.
// No painting, renderer changes or writes to the user's active editor.
export async function shadowInputs(page,save){
  const {chart}=await page.evaluate(async()=>{
    const {textureSlots}=await import('/src/studio/overrides.js')
    const {inheritSource}=await import('/src/studio/material-slots.js')
    const {look,attachments}=lab.s
    if(!lab.runtime.root.nativeOnly||!lab.body.tileUV||look.shade!=='studio'||!inheritSource(look))
      throw Error('Use a native Petite head with Studio shading and inherited materials for --shadow.')
    if(attachments.mapFaceOcclusion||textureSlots.some(k=>attachments[k]&&!look.textureOverrides)||
       (look.mapFaceStrength??100)!==100)
      throw Error('Existing face occlusion, hidden textures or custom face strength. Omit --shadow to preserve the texture setup.')
    const body=lab.body
    let shade
    lab.stage.figure.group.traverse(o=>{
      const attr=o.geometry?.attributes.shade
      if(attr&&attr.count===body.baseIndex.length)shade=attr
    })
    if(!shade)throw Error('Missing head occlusion attribute.')
    const chart={base:[...body.baseIndex],tri:[...body.indices],uv:[...body.tileUV],
      shade:Array.from({length:shade.count},(_,i)=>shade.getX(i))}
    return {chart}
  })
  fs.writeFileSync('chart.json',JSON.stringify(chart))
  await collectHair(page)
  for(const v of ['left','45'])await save('preview',v,1280)
}

export async function collectHair(page,file='hair.json'){
  const hair=await page.evaluate(()=>{
    const hair=['Beard','Mustache'].flatMap(name=>{
      const mesh=lab.stage.figure.group.getObjectByName(name)
      const f=mesh?.userData.faceFibers
      if(!mesh?.visible||!f?.roots?.length||f.shaved)return []
      return [{ids:f.roots.map(r=>r.id),mat:mesh.matrixWorld.toArray(),
        points:[...f.points],widths:[...f.widths],colors:[...f.colors]}]
    })
    if(!hair.length)throw Error('No facial strands to shade.')
    return hair
  })
  fs.writeFileSync(file,JSON.stringify(hair))
}

export async function verifyShadow(page){
  const digest=createHash('sha256').update(fs.readFileSync('face-occlusion.png')).digest('hex')
  const counts=await page.evaluate(id=>{
    const {look,attachments}=lab.s
    if(attachments.mapFaceOcclusion?.id!==id||!look.textureOverrides||look.mapFaceStrength!==100)
      throw Error('The trial did not retain its face occlusion map.')
    return ['Beard','Mustache'].map(name=>{
      const mesh=lab.stage.figure.group.getObjectByName(name)
      return mesh?.userData.faceFibers?.roots.length??0
    })
  },digest)
  const metrics=JSON.parse(fs.readFileSync('recheck-metrics.json'))
  if(metrics.upper_lip_tip_crossings||metrics.roots_on_lip)
    throw Error('The reopened trial has lip intrusions. Check the photo alignment before use.')
  if(!fs.readFileSync('preview-fibers.json').equals(fs.readFileSync('recheck-fibers.json')))
    throw Error('Mustache geometry changed on reopen. Inspect before applying.')
  console.log('Reopened shadow fit', {beard:counts[0],mustache:counts[1]})
}
