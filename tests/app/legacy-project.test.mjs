import {test} from 'node:test'
import assert from 'node:assert/strict'
import {normalizeSavedProject,recoverSources} from '../../src/app/legacy-project.js'
import {project} from '../../src/app/models.js'
import {bundle,normalizeProject,readProject} from '../../src/app/storage.js'
import {rigSignature,detachRig} from '../../src/rig/schema.js'
import {cameraDefaults} from '../../src/app/reference-data.js'

async function example(preset='ue:Test'){
  const doc=project('neutral','epic')
  doc.version=3
  doc.preset=preset
  if(preset.startsWith('ue:'))doc.head.preset=preset
  doc.rig={version:1,mode:'shapes',options:{multi:true,reel:true,clip:{id:'FaceROM',start:0,end:8}}}
  for(const [i,k] of ['rigBody','rigFace','rigShapes'].entries())
    doc.attachments[k]={id:String(i+1).repeat(64),name:k,bytes:128}
  doc.rig.signature=await rigSignature(doc)
  return doc
}
const read=doc=>normalizeSavedProject(doc,null,normalizeProject)
test('a verified old rig keeps its fitted sources after removal and a second open',async()=>{
  const old=await example()
  const migrated=await read(old)
  assert.equal(await rigSignature(migrated),migrated.rig.signature)
  assert.equal(migrated.rig.options.reel,true)
  assert.equal(migrated.rig.options.clip,null)
  assert.equal(migrated.head.preset,'dna:'+old.attachments.rigFace.id)
  const editable=await read(detachRig(migrated))
  assert.equal(editable.attachments.body.id,old.attachments.rigBody.id)
  assert.equal(editable.attachments.face.id,old.attachments.rigFace.id)
  assert.equal(old.preset,'ue:Test')
})
test('never rebind changed rig data or infer unsupported animation ranges',async()=>{
  const old=await example('petite')
  const migrated=await read(old)
  assert.equal(migrated.preset,'asian')
  assert.equal(await rigSignature(migrated),migrated.rig.signature)
  old.rig.options.clip.start=1
  await assert.rejects(read(old),/range/)
  old.attachments.rigBody.id='a'.repeat(64)
  await assert.rejects(read(old),/match/)
})
test('a sibling must match the original shape and cannot replace its presentation',async()=>{
  const source=await example()
  const original=detachRig(structuredClone(source))
  original.name='Recovered'
  const restored=await recoverSources(original,source)
  assert.equal(restored.name,'Recovered')
  assert.equal(restored.rig,undefined)
  assert.equal(restored.attachments.body.id,source.attachments.rigBody.id)
  original.targets[0]=15
  await assert.rejects(recoverSources(original,source),/identical/)
  await assert.rejects(read(original),/projects:recover/)
})
test('only complete legacy orthographic camera records get default frame and pivot',async()=>{
  const old=project('neutral','epic')
  old.version=3
  const ref={id:'a'.repeat(64),name:'sheet',height:1.7,x:0,y:0,flip:false,camera:{...cameraDefaults}}
  old.attachments.referenceFront=ref
  const saved=await read(structuredClone(old))
  assert.equal(saved.attachments.referenceFront.camera.pivot,0)
  ref.camera.ortho=false
  await assert.rejects(read(old),/reference camera/)
})

test('recovery copies only verified identity assets and stays atomic on damage',async()=>{
  const {zipSync,strToU8}=await import('fflate')
  const {fingerprint}=await import('../../src/state/source.js')
  const {recoverBundle}=await import('../../src/app/project-recovery.js')
  const donor=await example(),files={}
  for(const [i,a] of Object.values(donor.attachments).entries()){
    const bytes=new Uint8Array(128).fill(i+1)
    a.id=await fingerprint(bytes)
    files['assets/'+a.id]=bytes
  }
  donor.rig.signature=await rigSignature(donor)
  files['project.json']=strToU8(JSON.stringify(donor))
  const original=detachRig(structuredClone(donor)),before=structuredClone(original),dest={}
  const restored=await recoverBundle(original,dest,zipSync(files))
  assert.deepEqual(original,before)
  assert.deepEqual(Object.keys(dest).sort(),[restored.attachments.body,restored.attachments.face].map(a=>'assets/'+a.id).sort())
  files['assets/'+restored.attachments.face.id][2]++
  const empty={}
  await assert.rejects(recoverBundle(original,empty,zipSync(files)),/valid rig data/)
  assert.deepEqual(empty,{})
})
test('only older DNA attachments need validation schemas and fake records are rejected',async()=>{
  const {schemasFor,prepareMigration,pins}=await import('../../src/character/project-migration.js')
  const s=project('neutral','epic')
  assert.equal(await prepareMigration(s),false)
  s.attachments={body:{format:'creator-body'},face:{format:'humanoit-face-fit'}}
  assert.deepEqual(schemasFor(s),[])
  s.attachments.face={}
  assert.deepEqual(schemasFor(s),['face-schema'])
  const [n,id]=pins['face-schema']
  await assert.rejects(prepareMigration(s,{['assets/'+id]:new Uint8Array(n)}),/Damaged/)
  s.attachments.body={}
  assert.deepEqual(schemasFor(s),['body-schema','face-schema'])
})

test('embedded bodies open and save without a local schema or Companion',async()=>{
  const {prepareMigration,includeMigration,pins}=await import('../../src/character/project-migration.js')
  const state=project('neutral','epic')
  const id='a'.repeat(64)
  state.attachments.body={id,name:'body.dna'}
  // Attachment contents are checked separately by the DNA reader.
  const archive={['assets/'+id]:new Uint8Array(32)}
  assert.equal(await prepareMigration(state,archive),false)
  await includeMigration(state,archive)
  assert.deepEqual(Object.keys(archive),['assets/'+id])
  archive['assets/'+pins['body-schema'][1]]=new Uint8Array(4)
  await assert.rejects(prepareMigration(state,archive),/Damaged/)
})

test('separate body vertices follow welded quad corners and reject conflicting seams',async()=>{
  const {bodyCorrespondence}=await import('../../src/dna/import-layout.js')
  const {Writer}=await import('../../src/dna/format.js')
  const w=new Writer()
  for(let i=0;i<3;i++){
    w.u32(6)
    for(let j=0;j<6;j++)w.u32(j)
  }
  w.u32(2)
  for(const row of [[0,1,2,3],[1,4,5,2]]){
    w.u32(4)
    for(const id of row)w.u32(id)
  }
  const quads=Uint32Array.of(6,7,8,9,13,10,11,12,12,11,14,15)
  assert.deepEqual(bodyCorrespondence(quads,w.result(),6),Uint16Array.of(10,11,12,13,14,15))
  assert.throws(()=>bodyCorrespondence(quads,w.result(),7),/Incomplete/)
  quads[9]=17
  assert.throws(()=>bodyCorrespondence(quads,w.result(),6),/correspondence/)
})

test('invalid embedded DNA cannot supply its own reference or paint chart',async()=>{
  const {needsFaceRecord,projectPaintLayout,faceImportLayout,bodyImportLayout,parts}=await import('../../src/dna/import-layout.js')
  const {assemble,directory}=await import('../../src/dna/format.js')
  const fake=assemble(parts,Object.fromEntries(Object.keys(parts).map(k=>[k,new Uint8Array(12)])))
  const {layers}=directory(fake)
  assert.equal(await needsFaceRecord(fake),true)
  await assert.rejects(projectPaintLayout(fake),/body mesh/)
  await assert.rejects(faceImportLayout(layers),/face metadata/)
  await assert.rejects(bodyImportLayout(layers,{}),/pose data/)
})

test('extended head sizes survive project save and reopen',async()=>{
  const s=project('neutral')
  for(const scale of [.5,2,2.5]){
    s.head.scale=scale
    const reopened=await readProject(await bundle(s))
    assert.equal(reopened.head.scale,scale)
  }
})
