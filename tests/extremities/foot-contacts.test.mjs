import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fitFootContacts,installedFootContacts} from '../../scripts/character-runtime/foot-contacts.mjs'
import {bindingKey} from '../../services/content-catalog.mjs'
import files from '../../services/pack-files.json' with {type:'json'}
import {makeRecord} from '../../src/character/migration-records.js'
import {decodeRecord} from '../../src/character/compatibility.js'
import {attachmentOrder,coverPoints,fittedCover,importFootCover} from '../../src/extremities/foot-contacts.js'
import {footBindingTriangles,footTopology} from '../../src/extremities/foot-residual.js'

// Two squares with separate material and welded indices. Swapping the
// squares leaves all faces intact but invalidates the package's offsets.
function fixture(){
  const base=Float32Array.of(0,0,0,1,0,0,1,1,0,0,1,0, 2,0,0,3,0,0,3,1,0,2,1,0)
  const layout={vertex:Uint32Array.of(4,5,6,7,0,1,2,3),faces:Uint32Array.of(0,1,2,3,4,5,6,7)}
  const authored=Uint32Array.of(4,5,6,4,6,7,0,1,2,0,2,3)
  const body={base,anchor:base,triangles:Uint32Array.of(0,1,2,0,2,3,4,5,6,4,6,7)}
  const side=()=>({map:Array.from(layout.vertex),cover:{pad:[0,1,3,6],heel:[6,11]}})
  const fit={topology:footTopology({anchor:base,triangles:authored}),sha256:'study',left:side(),right:side()}
  return {body,fit,layout,authored}
}

test('a corner offset needs the original order, even when all triangles still exist',async()=>{
  const {body,fit,layout,authored}=fixture()
  assert.equal(footBindingTriangles(body,fit.topology),undefined)
  assert.deepEqual(attachmentOrder(body,fit.topology,layout),authored)
  const earlier={...body,triangles:authored}
  assert.equal(footBindingTriangles(earlier,fit.topology),authored)
  assert.equal(await importFootCover(earlier,fit,'left'),undefined)
  assert.equal(await importFootCover(body,{left:{}},'left'),undefined)
  assert.throws(()=>attachmentOrder(body,123,layout),/different topology/)
  layout.faces[0]=99
  assert.throws(()=>attachmentOrder(body,fit.topology,layout),/Invalid foot attachment chart/)
})

test('packed contacts preserve orientation on both feet without a mesh at runtime',async()=>{
  const {body,fit,layout,authored}=fixture()
  const packed=fitFootContacts({...body,anchor:undefined},fit,layout)
  const record=await decodeRecord(makeRecord(packed))
  for(const side of ['left','right']){
    const contacts=fittedCover(fit,side,record)
    assert.deepEqual(contacts,coverPoints(fit[side].cover,authored,side==='left'?1:-1))
    assert.deepEqual(contacts.get('pad'),side==='left'?
      [{k:0,a:15,b:18,c:12},{k:3,a:0,b:3,c:6}]:
      [{k:0,a:15,b:12,c:18},{k:3,a:0,b:6,c:3}])
  }
})

test('invalid contact offsets and stale or cross-foot conversion records are rejected',()=>{
  const {body,fit,layout,authored}=fixture()
  const record=fitFootContacts(body,fit,layout)
  for(const list of [[0,-1],[0,12],[0],[0,1.5],[2,3]])assert.throws(()=>coverPoints({a:list},authored,1),/Invalid/)
  assert.throws(()=>fittedCover(fit,'left',{...record,sha256:'other'}),/Mismatched/)
  assert.throws(()=>fittedCover(fit,'right',{...record,topology:0}),/Mismatched/)
  record.left.pad[0]=99
  assert.throws(()=>fittedCover(fit,'left',record),/Invalid/)
  record.left.pad[0]=record.left.pad[1]
  assert.throws(()=>fittedCover(fit,'left',record),/Invalid/)
  record.right.heel=new Uint16Array(0)
  assert.throws(()=>fittedCover(fit,'right',record),/Invalid/)
})

test('a missing optional binding needs no chart and an invalid installed copy is rejected',async t=>{
  const home=await mkdtemp(join(tmpdir(),'foot-contacts-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const {body}=fixture()
  assert.equal(await installedFootContacts(home,body),undefined)
  const library=join(home,'PrivateAssets','Library')
  await mkdir(library,{recursive:true})
  const {sha256,bytes}=files[bindingKey],path=join(library,sha256)
  await writeFile(path,'{}')
  await assert.rejects(installedFootContacts(home,body),/Invalid foot binding/)
  await writeFile(path,Buffer.alloc(bytes))
  await assert.rejects(installedFootContacts(home,body),/Damaged foot binding/)
})
