import assert from 'node:assert/strict'
import {readFile,writeFile,realpath,mkdtemp,mkdir} from 'node:fs/promises'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {readProfileFiles} from '../profile.mjs'
import {readArray,decodeComponent} from '../../../src/character/arrays.js'
import {petiteSurface} from '../../../src/character/petite-surface.js'
import {petiteBlocks} from '../petite-surface.mjs'
import {rebaseFace} from '../petite-face.mjs'
import {compactMotion} from './motion.mjs'

process.umask(0o077)
const [from,petite,measurements,study]=process.argv.slice(2)
const review=await realpath(join(homedir(),'Humanoit/PrivateAssets/Review'))
for(const folder of [from,petite,measurements,study])assert.ok((await realpath(folder)).startsWith(review+'/'))
const files=await readProfileFiles(join(from,'PrivateAssets/CharacterRuntime'))
const home=await mkdtemp(join(review,'petite-model-'))
const root=join(home,'PrivateAssets/CharacterRuntime')
await mkdir(root,{recursive:true})
const hashes={}
async function save(name,bytes){
  await writeFile(join(root,name),bytes,{flag:'wx'})
  hashes[name]=createHash('sha256').update(bytes).digest('hex')
}
const blocks=[]
const types=new Map([[Float32Array,'f4'],[Float64Array,'f8'],[Uint32Array,'u4'],[Uint16Array,'u2'],[Int16Array,'i2'],[Uint8Array,'u1']])
let offset=0
function append(a){
  const ref=[types.get(a.constructor),offset,a.length]
  assert.ok(ref[0])
  const pad=(8-a.byteLength%8)%8
  blocks.push(Buffer.from(a.buffer,a.byteOffset,a.byteLength),Buffer.alloc(pad))
  offset+=a.byteLength+pad
  return ref
}
function component(id){
  const bytes=files.get(id+'.hcs')
  const len=bytes.readUInt32LE()
  const info=JSON.parse(bytes.toString('utf8',4,4+len))
  const payload=bytes.subarray(Math.ceil((4+len)/8)*8)
  const weights=files.get(id+'.student')
  const model=decodeComponent(id,weights,bytes)
  function calibrated(name){return readArray(payload,info.support[name])}
  return {info,model,weights,calibrated}
}
const body=component('body'),face=component('face')
const exportInfo=JSON.parse(await readFile(join(petite,'manifest.json')))
const geometry={blocks:petiteBlocks}
const headCount=exportInfo.files['head-anchor'].count/3
petiteSurface(body.model,petiteBlocks,headCount)
for(const [name,key] of [['bind','originMesh'],['bindJoints','originJoints'],['identity','originRaw']]){
  const bytes=await readFile(join(petite,name+'.bin'))
  const a=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.length/4)
  assert.deepEqual(a,body.model[key])
  geometry[name]=append(a)
}
const contours=JSON.parse(await readFile(measurements,'utf8'))
assert.equal(contours.length,30)
const spec={geometry,body:{contours,headCount},face:{}}
for(const [id,item] of [['body',body],['face',face]]){
  const {info,weights}=item
  const {layerBytes,parameters,student}=info
  const target=spec[id]
  Object.assign(target,{layerBytes,parameters,student})
  if(id==='body')await save('body.student',weights)
}
async function observed(name){return JSON.parse(await readFile(join(study,name+'.json')))}
spec.portrait=await observed('portrait')
spec.detail=await observed('detail-layout')
await save('detail.student',await readFile(join(study,'detail.student')))
const models=await observed('motion-fit')
spec.drivers=(await observed('motion-ids')).map(({joint,active,model})=>{
  const [radius,cut,norm,axis,rotation]=models[model]
  return [joint,radius,cut,norm,axis,[0,...active],rotation]
})
const b=body.model
Object.assign(spec.body,{jointNames:exportInfo.jointNames,vertexCount:b.vertexCount,
  rawNames:b.rawNames,shapeCount:b.shapeCount,globalCount:b.globalCount,
  surface:b.surface,dependent:b.dependent,unfitMesh:append(b.unfitMesh),unfitJoints:append(b.unfitJoints)})
spec.face.jointNames=face.model.jointNames
spec.face.patches=face.model.patches.map(({id,modes})=>({id,modes,
  points:append(face.calibrated(id+'Ids')),gain:append(face.calibrated(id+'Weights'))}))
const rebased=rebaseFace(spec.face,face.weights,b.originMesh,spec.body.headCount,spec.portrait.fit.gains)
spec.face=rebased.face
await save('face.student',rebased.bytes)
for(const id of ['pose','skinning']){
  const item=component(id)
  const {offsets,input}=compactMotion(id,item,b.jointNames.length,b.vertexCount)
  spec[id]={student:item.info.student,starts:append(offsets),inputs:append(input)}
  await save(id+'.student',item.weights)
}
await save('calibration.bin',Buffer.concat(blocks))
await save('model.json',Buffer.from(JSON.stringify(spec)))
await writeFile(join(root,'sha256.json'),JSON.stringify(hashes,null,2),{flag:'wx'})
console.log(home)
