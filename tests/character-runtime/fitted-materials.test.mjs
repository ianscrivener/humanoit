import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises'
import {registerHooks} from 'node:module'
import {tmpdir} from 'node:os'
import {basename,join} from 'node:path'
import recipe from '../../services/character-maps/recipe.json' with {type:'json'}
import {materialSurface,nativeTiles} from '../../scripts/character-runtime/native-surface.mjs'

// The production baker is pinned to the full model. Supply two tiny test
// maps and their own catalog pins, retaining real packing and verification.
const digest=data=>createHash('sha256').update(data).digest('hex')
async function fixture(){
  const maps=recipe.outputs.map((name,i)=>[name,'sample '+i])
  const pins=Object.fromEntries(maps.map(([key,bytes])=>[key,{bytes:bytes.length,sha256:digest(bytes)}]))
  const data=(type,value)=>'data:'+type+';base64,'+Buffer.from(value).toString('base64')
  const fake=data('text/javascript','export const bakeProfileMaps=async()=>new Map('+JSON.stringify(maps)+'.map(([k,v])=>[k,Buffer.from(v)]))')
  const hooks=registerHooks({load(url,context,next){
    const out=next(url,context)
    if(!url.endsWith('/fitted-materials.mjs?sheet'))return out
    return {...out,source:String(out.source)
      .replace('../../services/character-maps/index.mjs',fake)
      .replace('../../services/pack-files.json',data('application/json',JSON.stringify(pins)))}
  }})
  try{return await import('../../scripts/character-runtime/fitted-materials.mjs?sheet')}
  finally{hooks.deregister()}
}

test('fitted materials preserve each native tile and baked byte without the old positions',async t=>{
  const {freezeMaterials,readFittedMaterials,profileTiles}=await fixture()
  const home=await mkdtemp(join(await realpath(tmpdir()),'humanoit-fitted-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  const dir=join(home,'PrivateAssets/Materials')
  await mkdir(dir,{recursive:true})
  const surface={
    base:Float32Array.of(0,1,0,1,1,0,1,2,.1,0,2,.1,1,0,.1,0,0,.1),
    triangles:Uint32Array.of(0,1,2,0,2,3,5,4,1,5,1,0),headEnd:6,vertexCount:6,
    baseIndex:Uint32Array.of(0,1,2,3,4,5),quads:Uint32Array.of(0,1,2,3,5,4,1,0),diagonal:Uint8Array.of(0,0)
  }
  const tiles=nativeTiles(surface),original=materialSurface(surface).get('layout.bin')
  const save=await freezeMaterials(surface)
  const updated={...surface,base:surface.base.map((x,i)=>x+.01*Math.sin(i)),surfaceFit:true}
  const changed={...updated,triangles:surface.triangles.with(3,1)}
  await assert.rejects(save(home,changed),/topology/)
  await assert.rejects(freezeMaterials(updated),/already/)
  await save(home,updated)
  await assert.rejects(save(home,updated),/EEXIST/)
  await assert.rejects(readFittedMaterials(home,changed),/topology/)
  const path=join(dir,'Fitted')
  assert.deepEqual((await readdir(path)).sort(),['face.bin','body.bin','manifest.json',...recipe.outputs.map(k=>basename(k))].sort())
  // Neither packing nor paint transfer needs access to the pre-fit body.
  delete updated.base
  const {layout,maps}=await readFittedMaterials(home,updated)
  assert.deepEqual(layout,original)
  assert.deepEqual([...maps.values()].map(x=>x.toString()),['sample 0','sample 1'])
  const restored=await profileTiles(home,updated)
  for(const tile of ['face','body'])for(const key of ['indices','uv'])
    assert.deepEqual(restored[tile][key],tiles[tile][key])
  const manifest=join(path,'manifest.json'),record=JSON.parse(await readFile(manifest))
  const file=basename(recipe.outputs[0])
  await writeFile(join(path,file),'modified')
  await assert.rejects(readFittedMaterials(home,updated),/material mismatch/)
  record.hashes[file]=digest('modified')
  await writeFile(manifest,JSON.stringify(record))
  await assert.rejects(readFittedMaterials(home,updated),/checksum mismatch/)
})
