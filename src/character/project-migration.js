import {fileRoute,matchesHash} from '../../services/package-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {ensureCompanion,localFetch} from '../platform/companion.js'
import {fingerprint} from '../state/source.js'
import {converted,decodeRecord,inventory,registerRecord} from './compatibility.js'
import {rotationKey,schemaPins as pins} from './legacy-pins.js'
import {dnaAttachment} from './identity-format.js'

// Only accept the pinned validation records, even in a user-supplied bundle.
// Never treat a project-provided schema as authority for its own rig.
export {pins}
const recordPath=name=>'assets/'+pins[name][1]
const ready=new Map()
export function schemasFor({attachments={},engine}){
  if(engine!=='epic')return []
  return ['body','face'].filter(k=>dnaAttachment(k,attachments[k])).map(k=>k+'-schema')
}
export async function verifyRecord(name,bytes){
  if(!Object.hasOwn(pins,name)||bytes?.length!==pins[name][0]||await fingerprint(bytes)!==pins[name][1])
    throw Error('Damaged character migration record. Reopen the original project to convert it again.')
}
const cancelled=()=>new DOMException('Project conversion cancelled. The original is unchanged.','AbortError')
async function installed(key){
  const response=await localFetch('packages',fileRoute(key),{cache:'no-store'},{interactive:false})
  if(response.status===404)return null
  if(!response.ok)throw Error('Reconnect Companion to convert this project.')
  const bytes=new Uint8Array(await response.arrayBuffer())
  if(!matchesHash(files[key],bytes.length,await fingerprint(bytes)))throw Error('Invalid DNA package. Check Companion and retry.')
  return bytes
}
async function readSources(names){
  if(!await ensureCompanion('packages',{migration:true}))throw cancelled()
  const keys=[...new Set(names.map(name=>name===rotationKey?'Runtime/dna/face-v1.bin':'Runtime/dna/assembly-v1.bin'))]
  const inputs={}
  let offered=false
  for(const key of keys){
    let data=await installed(key)
    if(!data&&!offered){
      offered=true
      const {characterSetup}=await import('../app/character-setup.js')
      if(!(await characterSetup({migration:true}))?.ready)throw cancelled()
      data=await installed(key)
    }
    if(!data)throw Error('The DNA package is incomplete. Check Companion and reopen the original.')
    inputs[key]=data
  }
  return inputs
}

async function prepare(names){
  const inputs=await readSources(names)
  if(names.includes('layout-combined')){
    const {unpackAssembly}=await import('../dna/archive.js')
    const body=unpackAssembly(inputs['Runtime/dna/assembly-v1.bin'])
    await registerPaint({name:'combined_lod0_mesh',count:body.counts[0],
      layout:body.combined0Topology,uv:body.combined0UV})
  }
  if(names.includes(rotationKey)){
    const {unpackFaceArchive}=await import('../dna/face.js')
    await acceptRotation(unpackFaceArchive(inputs['Runtime/dna/face-v1.bin']))
  }
}

// Third-party face files may round their rest angles. Preserve the original
// comparison tolerance without retaining a duplicate rig, hierarchy or UVs.
async function acceptRotation({rotation}){
  const {makeRecord}=await import('./migration-records.js')
  const bytes=makeRecord({rotation})
  await verifyRecord(rotationKey,bytes)
  registerRecord(rotationKey,{rotation})
  ready.set(rotationKey,bytes)
}

async function localRotation(){
  if(ready.has(rotationKey))return true
  const available=await inventory({legacy:true})
  const key=Object.hasOwn(available,rotationKey)?rotationKey:'face-schema'
  if(!Object.hasOwn(available,key))return false
  const data=await converted(key)
  if(key==='face-schema'){
    // Previously installed records may have variable ZIP timestamps.
    const {makeRecord}=await import('./migration-records.js')
    await verifyRecord(key,makeRecord(data))
  }
  await acceptRotation(data)
  return true
}

export async function referenceRotation(){
  if(!await localRotation())throw Error('Missing face rotation reference. Open the original project to convert it.')
  return (await converted(rotationKey)).rotation
}

async function registerPaint(meta){
  const {decodeLayout}=await import('../conform/topology.js')
  registerRecord('layout-combined',decodeLayout('combined',meta))
  ready.set('layout-combined',true)
}

async function needsReference(state,archive){
  const bytes=archive['assets/'+state.attachments.face.id]
  if(!bytes)throw Error('Missing saved face attachment.')
  const {needsFaceRecord}=await import('../dna/import-layout.js')
  return needsFaceRecord(bytes)
}

export async function prepareMigration(state,archive={},legacyPaint=false){
  const needed=schemasFor(state),missing=[]
  let changed=legacyPaint
  for(const key of needed){
    // Check previously converted bundles too. No project can supply its own
    // trusted format, and the browser no longer needs a body record.
    const bytes=archive[recordPath(key)]
    if(bytes)await verifyRecord(key,bytes)
    if(key!=='face-schema')continue
    const compact=archive[recordPath(rotationKey)]
    if(compact)await verifyRecord(rotationKey,compact)
    if(!await needsReference(state,archive))continue
    if(compact||bytes)await acceptRotation(await decodeRecord(compact??bytes))
    else{
      if(!await localRotation())missing.push(rotationKey)
      changed=true
    }
  }
  if(legacyPaint&&!ready.has('layout-combined')){
    const {projectPaintLayout}=await import('../dna/import-layout.js')
    const bytes=needed.includes('body-schema')&&archive['assets/'+state.attachments.body.id]
    const layout=bytes&&await projectPaintLayout(bytes)
    if(layout)await registerPaint(layout)
    else if(!Object.hasOwn(await inventory({legacy:true}),'layout-combined'))missing.push('layout-combined')
  }
  if(missing.length)await prepare(missing)
  return changed
}

export async function includeMigration(state,archive){
  if(!schemasFor(state).includes('face-schema')||!await needsReference(state,archive))return
  await referenceRotation()
  archive[recordPath(rotationKey)]=ready.get(rotationKey)
}
