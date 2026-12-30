// Offline only. Keep the source intact and verify a new private preview.
import {cp,lstat,mkdir,readFile,realpath,writeFile} from 'node:fs/promises'
import {dirname,join,resolve} from 'node:path'
import {homedir} from 'node:os'
import {createHash} from 'node:crypto'
import {varyRig} from './rig-variation.mjs'
import {decodeIsolated,loadIsolated} from './isolated.mjs'

process.umask(0o077)
const [source,output,requested,...extra]=process.argv.slice(2)
const stages=['--rig-variation','--procedural-mouth','--dental-support','--eye-refresh','--facial-refit','--sculpt-refit','--runtime-refit','--body-tree','--structure','--fitted-mesh','--rebuild-controls']
if(extra.length||requested!==undefined&&requested!=='--complete'&&!stages.includes(requested))throw Error('Unknown conversion option.')
if(!source||!output)throw Error('Supply a private source and a fresh review destination.')
const home=await realpath(source),destination=resolve(output)
const review=await realpath(join(homedir(),'Humanoit/PrivateAssets/Review'))
if(!destination.startsWith(review+'/')||destination.startsWith(home+'/')||
   await realpath(dirname(destination))!==dirname(destination))throw Error('Choose a fresh private review directory.')
if(await lstat(destination).catch(e=>{if(e.code!=='ENOENT')throw e}))
  throw Error('The destination already exists. Choose a fresh private directory.')
let model=await loadIsolated(home)
let saveMaterials
const {assets,converted}=model,records={}
const {rigVariation,portrait:{layout,surfaceMirror,faceControls},face,body,scan}=JSON.parse(assets.get('model.json'))
const structure=[body.bodyTree===2,surfaceMirror===1,layout.lashOrder===1,body.surfaceFlow!==undefined,scan?.anchorFit===1]
if(structure.some(Boolean)&&!structure.every(Boolean))throw Error('Incomplete fitted structure.')
const controls=[faceControls?.version,scan?.locations?.version,scan?.program?.version]
if(controls.some(v=>v!==undefined)&&(!controls.every(v=>v===1)||body.surfaceFlow!==2))
  throw Error('Incomplete fitted controls.')
const done=[rigVariation,layout.proceduralMouth,layout.dentalPins,layout.eyeRings,
  face.expressionRefit,face.expressionTrim,face.rigGraph,body.bodyTree,structure.every(Boolean)||undefined,
  body.surfaceFlow===2||undefined,faceControls?.version]
const pending=done.findIndex(v=>v===undefined)
if(requested==='--complete'&&pending<0)throw Error('The runtime is already fitted.')
if(requested==='--complete'&&done.slice(pending).some(v=>v!==undefined))throw Error('Inconsistent conversion history.')
const sequence=requested==='--complete'?stages.slice(pending):[requested]
for(const option of sequence){
  await upgrade(option,model)
  model=decodeIsolated(assets)
}

async function upgrade(option,model){
  if(option==='--rig-variation')console.log('Fixed pivot variation',varyRig(model))
  else if(option==='--procedural-mouth'){
    const {installMouth}=await import('./procedural-mouth.mjs')
    console.log('Procedural tongue and throat',installMouth(model))
  }else if(option==='--dental-support'){
    const {installDental}=await import('./dental-support.mjs')
    const {summary,migration}=installDental(model)
    console.log('Generated dental supports',summary)
    Object.assign(records,migration)
  }else if(option==='--eye-refresh'){
    const {installEyes}=await import('./eye-refresh.mjs')
    const {installLashes}=await import('./lash-refresh.mjs')
    const {installSkin}=await import('./skin-refresh.mjs')
    const {summary,migration}=installEyes(model)
    Object.assign(records,migration)
    console.log('Fitted globe surfaces',summary)
    console.log('Lash guides',installLashes(decodeIsolated(assets)))
    console.log('Facial skin',installSkin(decodeIsolated(assets)))
  }else if(option==='--facial-refit'){
    if(!model.head.eyeRings||!model.head.lashVariation||JSON.parse(assets.get('model.json')).face.skinRefresh?.version!==1)
      throw Error('Run the eye refresh before refitting the face.')
    const {installSkinCompletion}=await import('./skin-complete.mjs')
    const {installLashCompletion}=await import('./lash-complete.mjs')
    const {installExpressionRefit}=await import('./expression-refit.mjs')
    // Each stage reads the new skin spans or bind frame written by the previous one.
    console.log('Facial skin',installSkinCompletion(model))
    console.log('Lash binding',installLashCompletion(decodeIsolated(assets)))
    console.log('Expression response',installExpressionRefit(decodeIsolated(assets)))
  }else if(option==='--sculpt-refit'){
    const {installSculptRefit}=await import('./sculpt-refit.mjs')
    const {installSculptMap}=await import('./sculpt-map.mjs')
    const {installLashSupport}=await import('./lash-support.mjs')
    const {installPupilRefit}=await import('./pupil-refit.mjs')
    const {installExpressionTrim}=await import('./trim-expression.mjs')
    // The calibration, portrait and pupil passes touch independent spans.
    // Decode the updated skin before compacting the expression tables.
    console.log('Sculpt regions',installSculptRefit(model))
    console.log('Surface mirror',installSculptMap(model))
    console.log('Lash layout',installLashSupport(model))
    console.log('Pupil falloff',installPupilRefit(model))
    console.log('Inactive expressions',installExpressionTrim(decodeIsolated(assets)))
  }else if(option==='--runtime-refit'){
    const {installActiveExpression}=await import('./active-expression.mjs')
    const {installSkinBalance}=await import('./face-balance.mjs')
    const {installRegionSupport}=await import('./region-support.mjs')
    const {installNeckTransition}=await import('./neck-transition.mjs')
    const {installFacialSupport}=await import('./facial-support.mjs')
    const {installLashAttachment}=await import('./lash-attachment.mjs')
    const {installBodySkin}=await import('./body-skin.mjs')
    const {installMeasurementFit}=await import('./measurement-fit.mjs')
    const {installScanFit}=await import('./scan-fit.mjs')
    const {installPoseResponse}=await import('./pose-response.mjs')
    const {installHelperFit}=await import('./helper-fit.mjs')
    const {installBodyFrames}=await import('./body-frames.mjs')
    const {installBodySupport}=await import('./body-support.mjs')
    const {installRigGraph}=await import('./rig-graph.mjs')
    const {freezeMaterials}=await import('./fitted-materials.mjs')
    const {installSurfaceFit,preserveSurfaceConstraints}=await import('./surface-fit.mjs')
    // Keep authoring addresses stable while expanding region and lash support.
    // The final joint field uses the resulting rest pose and calibrated channels.
    console.log('Expression drivers',installActiveExpression(model))
    console.log('Facial skin balance',installSkinBalance(decodeIsolated(assets)))
    console.log('Sculpt boundaries',installRegionSupport(decodeIsolated(assets)))
    console.log('Neck transition',installNeckTransition(decodeIsolated(assets)))
    console.log('Facial registration and relief',installFacialSupport(decodeIsolated(assets)))
    console.log('Lash attachments',installLashAttachment(decodeIsolated(assets)))
    console.log('Skin calibration',installBodySkin(decodeIsolated(assets)))
    console.log('Tape stations',installMeasurementFit(decodeIsolated(assets)))
    console.log('Scan calibration',installScanFit(decodeIsolated(assets)))
    console.log('Body pose',installPoseResponse(decodeIsolated(assets)))
    console.log('Helper fit',installHelperFit(decodeIsolated(assets)))
    console.log('Body joint frames',installBodyFrames(decodeIsolated(assets)))
    console.log('Facial joints',installRigGraph(decodeIsolated(assets)))
    const current=decodeIsolated(assets)
    saveMaterials=await freezeMaterials(current.body)
    console.log('Fitted surface response',installSurfaceFit(current))
    console.log('Fitted surface constraints',preserveSurfaceConstraints(current.body,decodeIsolated(assets)))
    console.log('Secondary body influences',installBodySupport(decodeIsolated(assets)))
  }else if(option==='--body-tree'){
    if(!JSON.parse(assets.get('model.json')).face.rigGraph)throw Error('Run the runtime refit before building the body hierarchy.')
    const {installBodyTree}=await import('./body-tree.mjs')
    console.log('Anatomical hierarchy',installBodyTree(model))
  }else if(option==='--structure'){
    const {installSegmentTree}=await import('./body-tree.mjs')
    const {installSurfaceMirror}=await import('./sculpt-map.mjs')
    const {installLashOrder}=await import('./lash-order.mjs')
    const {installSurfaceFlow}=await import('./surface-flow.mjs')
    const {installScanAnchors}=await import('./scan-anchors.mjs')
    console.log('Segment hierarchy',installSegmentTree(model))
    console.log('Reflected surface',installSurfaceMirror(decodeIsolated(assets)))
    console.log('Lash paths',installLashOrder({assets}))
    console.log('Surface connections',installSurfaceFlow(decodeIsolated(assets)))
    console.log('Scan anchors',installScanAnchors(decodeIsolated(assets)))
  }else if(option==='--fitted-mesh'){
    const {installFittedMesh}=await import('./surface-flow.mjs')
    console.log('Shared fitted mesh',installFittedMesh(model))
  }else if(option==='--rebuild-controls'){
    if(model.body.surfaceFlow!==2)throw Error('Build the shared fitted mesh before fitting the controls.')
    const {installFaceControls}=await import('./face-controls.mjs')
    const {installScanLocations}=await import('./scan-locations.mjs')
    const {installScanProgram}=await import('./scan-program.mjs')
    // Fit each response on the same validated surface. Each pass updates
    // its own part of the profile and preserves the other measurements.
    console.log('Facial control targets',installFaceControls(model))
    console.log('Fitted scan targets',installScanLocations(model))
    console.log('Scan program',installScanProgram(model))
  }else if(!converted)throw Error('This preview already uses the Petite facial origin and reconstructed surface.')
}
await mkdir(destination)
const dir=join(destination,'PrivateAssets','CharacterRuntime')
await mkdir(dir,{recursive:true})
const hashes={}
for(const [key,bytes] of assets){
  hashes[key]=createHash('sha256').update(bytes).digest('hex')
  await writeFile(join(dir,key),bytes,{flag:'wx'})
}
await writeFile(join(dir,'sha256.json'),JSON.stringify(hashes,null,2),{flag:'wx'})
if((await loadIsolated(destination)).converted)throw Error('Incomplete conversion')
for(const name of ['Materials','Library','ProjectMigration']){
  const folder=join(home,'PrivateAssets',name)
  const stat=await lstat(folder).catch(e=>{if(e.code!=='ENOENT')throw e})
  if(!stat)continue
  if(!stat.isDirectory())throw Error('Invalid private folder')
  if(name==='ProjectMigration'){
    const {copyProjectRecords}=await import('./local-compatibility.mjs')
    const runtime=sequence.includes('--runtime-refit'),structure=sequence.includes('--structure')
    const rebuild=sequence.includes('--rebuild-controls')
    const refits={}
    if(runtime&&!rebuild)refits.passes=async input=>{
      const {fitScanPasses}=await import('./scan-support.mjs')
      const {record,summary}=fitScanPasses(model.body,model.scan.maskNames,input)
      console.log('Fitted scan passes',summary)
      return record
    }
    if(structure&&!rebuild)refits.samples=async input=>{
      const {fitTemplateSamples}=await import('./scan-anchors.mjs')
      const {record,summary}=fitTemplateSamples(model.body,input)
      console.log('Fitted template samples',summary)
      return record
    }
    if(runtime||structure||rebuild)refits.normals=async input=>{
      const {fitStateNormals}=await import('./state-record.mjs')
      return fitStateNormals(model.body,input)
    }
    await copyProjectRecords(home,destination,refits,{separateImports:structure,proceduralScan:rebuild})
    continue
  }
  await cp(folder,join(dirname(dir),name),{recursive:true,force:false,errorOnExist:true,async filter(path){
    const entry=await lstat(path)
    if(!entry.isDirectory()&&!entry.isFile())throw Error('Unexpected private file')
    return true
  }})
}
if(saveMaterials)console.log('Verified material charts',await saveMaterials(destination,model.body))
if(model.body.surfaceFlow===2){
  const {readFittedMaterials}=await import('./fitted-materials.mjs')
  const {mountMaterials}=await import('./material-routes.mjs')
  const {componentRoute}=await import('../../src/character/components.js')
  const {fittedMaterials,fittedMesh}=await import('../../src/character/fitted-mesh.js')
  const {layout}=await readFittedMaterials(destination,model.body)
  const routes=new Map()
  await mountMaterials(destination,routes,true)
  const materials=fittedMaterials(layout,routes.get(componentRoute+'lining.bin'))
  const mesh=fittedMesh({...model.body,...materials})
  if(!mesh.edgeRotations.length||mesh.indices.some((v,i)=>mesh.baseIndex[v]!==mesh.triangles[i]))
    throw Error('Fitted mesh failed corner verification')
  console.log('Verified fitted mesh',mesh.triangles.length/3,'triangles,',mesh.edgeRotations.length/4,'edge rotations')
  const {installedFootContacts}=await import('./foot-contacts.mjs')
  const contacts=await installedFootContacts(destination,model.body)
  if(contacts)records['foot-cover-v1']=contacts
}
if(Object.keys(records).length){
  const {makeRecord}=await import('../../src/character/migration-records.js')
  const store=join(dirname(dir),'ProjectMigration'),index=join(store,'manifest.json')
  await mkdir(store,{recursive:true})
  const pins=JSON.parse(await readFile(index,'utf8').catch(e=>{if(e.code!=='ENOENT')throw e;return '{}'}))
  for(const [name,record] of Object.entries(records)){
    const data=makeRecord(record),sha256=createHash('sha256').update(data).digest('hex')
    if(pins[name]?.sha256===sha256&&pins[name].bytes===data.length)continue
    await writeFile(join(store,sha256),data,{flag:'wx'})
    pins[name]={bytes:data.length,sha256}
  }
  await writeFile(index,JSON.stringify(pins))
}
const {mountCompatibility}=await import('./local-compatibility.mjs')
await mountCompatibility(destination,new Map())
console.log('Verified private Petite preview',destination)
