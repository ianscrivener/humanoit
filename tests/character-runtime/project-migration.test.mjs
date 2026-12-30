import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdtemp,realpath,mkdir,readFile,readdir,writeFile,rm,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {paintChart} from '../../src/character/paint-transfer.js'
import {mountCompatibility,copyProjectRecords,retainedProfileRecords} from '../../scripts/character-runtime/local-compatibility.mjs'
import {makeRecord} from '../../src/character/migration-records.js'

test('legacy paint follows each quad corner when the diagonal changes',()=>{
  const template={faces:[0,1,2,3],vertex:[10,20,30,40],tex:[2,1,0,3],uv:[2,1,2,0,1,0,1,1]}
  const triangles=[10,20,40,20,30,40]
  const chart=paintChart(template,triangles,0,6,1)
  assert.deepEqual([...chart.indices],[2,1,3,1,0,3])
  assert.deepEqual([...chart.uv],[1,1,1,0,0,0,0,1])
  assert.throws(()=>paintChart(template,[10,20,50,20,30,40],0,6,1),/corner/)
  assert.throws(()=>paintChart(template,triangles,0,5,1),/topology/)
})
test('private migration is optional and serves only validated objects',async t=>{
  const home=await mkdtemp(join(await realpath(tmpdir()),'project-test-')),routes=new Map()
  t.after(()=>rm(home,{recursive:true,force:true}))
  await mountCompatibility(home,routes)
  assert.deepEqual([...routes],[['/character/local/manifest.json',Buffer.from('{}')]])
  const dir=join(home,'PrivateAssets','ProjectMigration')
  await mkdir(dir,{recursive:true})
  const source=Buffer.from('synthetic')
  const sha256=createHash('sha256').update(source).digest('hex')
  const manifest=join(dir,'manifest.json'),file=join(dir,sha256)
  await writeFile(manifest,JSON.stringify({paint:{sha256,bytes:source.length}}))
  await writeFile(file,source)
  await mountCompatibility(home,routes)
  assert.deepEqual(routes.get('/character/local/'+sha256),source)
  assert.equal(routes.size,2)
  await writeFile(file,Buffer.alloc(source.length))
  await assert.rejects(mountCompatibility(home,new Map()),/Damaged/)
  await writeFile(manifest,JSON.stringify({paint:{sha256:'../bad',bytes:1}}))
  await assert.rejects(mountCompatibility(home,new Map()),/Invalid/)
})

test('repeated migration retains verified atlas tiles and fitted edits without importing old maps',async t=>{
  const home=await mkdtemp(join(await realpath(tmpdir()),'profile-test-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  assert.deepEqual(await retainedProfileRecords(home),{})
  const dir=join(home,'PrivateAssets','ProjectMigration'),index=join(dir,'manifest.json')
  await mkdir(dir,{recursive:true})
  assert.deepEqual(await retainedProfileRecords(home),{})
  await assert.rejects(mountCompatibility(home,new Map()),{code:'ENOENT'})
  async function put(bytes){
    const sha256=createHash('sha256').update(bytes).digest('hex')
    await writeFile(join(dir,sha256),bytes)
    return {sha256,bytes:bytes.length}
  }
  const tile=await put(Buffer.alloc(2048*2048*4,143)),edit=await put(Buffer.from('synthetic'))
  const records={'dental-frames':edit,'dental-edits':edit,'eye-edits':edit}
  for(let i=0;i<9;i++)records['native-relief-'+i]=tile
  await writeFile(index,JSON.stringify({...records,'native-relief-9':tile,'petite.jpg':edit,passes:edit}))
  assert.deepEqual(await retainedProfileRecords(home),records)
  await writeFile(index,JSON.stringify({'native-relief-2':edit}))
  await assert.rejects(retainedProfileRecords(home),/map size/)
  await writeFile(index,JSON.stringify({'native-relief-2':tile}))
  await writeFile(join(dir,tile.sha256),Buffer.alloc(tile.bytes))
  await assert.rejects(retainedProfileRecords(home),/Damaged/)
})

test('paint follows reordered quads with independent seam rows',()=>{
  const template={faces:[0,1,2,3,4,5,6,7],vertex:[0,1,2,3,1,4,5,2],
    tex:[0,1,2,3,4,5,6,7],uv:new Float32Array(16)}
  const triangles=Uint32Array.of(4,5,2,4,2,1, 0,1,3,1,2,3)
  const {indices}=paintChart(template,triangles,0,12,0)
  assert.deepEqual([...indices],[5,6,7,5,7,4, 0,1,3,1,2,3])
  assert.throws(()=>paintChart(template,triangles.fill(0),0,12,0),/corner/)
})

test('procedural scans upgrade without reading retired records and label the reconstructed normals',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'procedural-test-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const base='PrivateAssets/ProjectMigration',old=join(root,'old'),out=join(root,'new')
  const from=join(old,base),target=join(out,base)
  await mkdir(from,{recursive:true})
  await mkdir(join(out,'PrivateAssets'),{recursive:true})
  const pin=data=>({sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length})
  const input=makeRecord({version:2,levels:[]}),normals=pin(input)
  await writeFile(join(from,normals.sha256),input)
  const missing=pin(Buffer.from('no longer installed'))
  const source={normals,passes:missing,samples:missing}
  await writeFile(join(from,'manifest.json'),JSON.stringify(source))
  const response={version:3,levels:[{rest:Float32Array.of(0,0,0)}]}
  await copyProjectRecords(old,out,{normals:record=>{
    assert.equal(record.version,2)
    return response
  }},{proceduralScan:true})
  const fitted={...pin(makeRecord(response)),version:3}
  assert.deepEqual(JSON.parse(await readFile(join(target,'manifest.json'))),{normals:fitted})
  assert.deepEqual((await readdir(target)).sort(),['manifest.json',fitted.sha256].sort())
  assert.deepEqual(JSON.parse(await readFile(join(from,'manifest.json'))),source)
  assert.deepEqual(await readFile(join(from,normals.sha256)),Buffer.from(input))
  await mountCompatibility(out,new Map())
})

test('upgrading a private preview copies only referenced, verified objects and keeps the old home intact',async t=>{
  const root=await mkdtemp(join(await realpath(tmpdir()),'upgrade-test-'))
  t.after(()=>rm(root,{force:true,recursive:true}))
  const old=join(root,'before'),out=join(root,'after'),base='PrivateAssets/ProjectMigration'
  const dir=join(old,base),index=join(dir,'manifest.json')
  await mkdir(dir,{recursive:true})
  await mkdir(join(out,'PrivateAssets'),{recursive:true})
  async function put(data){
    const sha256=createHash('sha256').update(data).digest('hex')
    await writeFile(join(dir,sha256),data)
    return {sha256,bytes:data.length}
  }
  const paint=await put(Buffer.from('synthetic paint'))
  const records={paint,alias:paint,'petite.jpg':await put(Buffer.from('obsolete')),
    passes:await put(makeRecord({masks:Float32Array.of(1,0,.5)}))}
  await put(Buffer.from('unreferenced'))
  await writeFile(index,JSON.stringify(records))
  const replacement={fields:Float32Array.of(1,0,.25),version:1}
  await copyProjectRecords(old,out,{passes:({masks})=>{
    assert.deepEqual(masks,Float32Array.of(1,0,.5))
    return replacement
  }})
  const target=join(out,base)
  const data=makeRecord(replacement)
  const passes={sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length}
  assert.deepEqual((await readdir(target)).sort(),[paint.sha256,passes.sha256,'manifest.json'].sort())
  assert.deepEqual(JSON.parse(await readFile(join(target,'manifest.json'))),{paint,alias:paint,passes})
  assert.deepEqual(JSON.parse(await readFile(index)),records)
  await mountCompatibility(out,new Map())
  await writeFile(join(dir,paint.sha256),Buffer.alloc(paint.bytes))
  await assert.rejects(copyProjectRecords(old,out),/Damaged/)
  await rm(index)
  await symlink(join(target,'manifest.json'),index)
  await assert.rejects(copyProjectRecords(old,out),/inventory/)
})
