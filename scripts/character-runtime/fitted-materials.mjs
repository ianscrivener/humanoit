// Freeze the native chart and the two procedural vertex bakes before
// calibrating the predictor. No rest coordinates or rig data are retained.
import {createHash} from 'node:crypto'
import {lstat,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises'
import {basename,dirname,join,resolve} from 'node:path'
import {bakeProfileMaps} from '../../services/character-maps/index.mjs'
import recipe from '../../services/character-maps/recipe.json' with {type:'json'}
import files from '../../services/pack-files.json' with {type:'json'}
import {validate} from '../../services/package-store.mjs'
import {readArray} from '../../src/character/arrays.js'
import {joinTiles,materialSurface,nativeTiles} from './native-surface.mjs'

const folder=home=>resolve(home,'PrivateAssets/Materials/Fitted')
const digest=data=>createHash('sha256').update(data).digest('hex')
const bytes=a=>Buffer.from(a.buffer,a.byteOffset,a.byteLength)
const tileBytes=({indices,uv})=>Buffer.concat([bytes(indices),bytes(uv)])
const packedLayout=(surface,tiles)=>materialSurface(surface,null,tiles).get('layout.bin')

function topology({triangles,baseIndex,vertexCount,headEnd}){
  if(!(triangles instanceof Uint32Array)||triangles.length%6||headEnd%6||
    !(headEnd>0&&headEnd<triangles.length)||baseIndex.length!==vertexCount||
    baseIndex.some((id,i)=>id!==i)||triangles.some(i=>i>=vertexCount))
    throw Error('Invalid fitted material topology')
  return digest(bytes(triangles))
}

function decodeTile(data,n){
  const count=(data.length-4*n)/8
  if(!Number.isSafeInteger(count)||count<3||count>n)throw Error('Invalid fitted chart size')
  const indices=readArray(data,['u4',0,n]),uv=readArray(data,['f4',4*n,2*count])
  if(indices.some(i=>i>=count)||uv.some(x=>!Number.isFinite(x)||x<0||x>1))
    throw Error('Invalid fitted chart values')
  return {indices,uv}
}

export async function readFittedMaterials(home,surface){
  const dir=folder(home)
  if(!surface.surfaceFit||await realpath(dir)!==dir)throw Error('Unexpected fitted material directory')
  const names=['face.bin','body.bin',...recipe.outputs.map(key=>basename(key))]
  if((await readdir(dir)).length!==names.length+1)throw Error('Unexpected fitted material inventory')
  async function read(name){
    const path=join(dir,name),stat=await lstat(path)
    if(!stat.isFile()||stat.nlink!==1||!stat.size||stat.size>64000000)throw Error('Invalid fitted material')
    return readFile(path)
  }
  const manifest=JSON.parse(await read('manifest.json'))
  const {headEnd,triangles}=surface
  if(manifest.version!==1||manifest.headEnd!==headEnd||manifest.topology!==topology(surface))
    throw Error('Fitted material topology mismatch')
  const data=new Map()
  for(const name of names){
    const raw=await read(name)
    if(digest(raw)!==manifest.hashes?.[name])throw Error('Fitted material mismatch '+name)
    data.set(name,raw)
  }
  const tiles=joinTiles(decodeTile(data.get('face.bin'),headEnd),decodeTile(data.get('body.bin'),triangles.length-headEnd))
  const layout=packedLayout(surface,tiles)
  if(digest(layout)!==manifest.layout)throw Error('Fitted chart mismatch')
  const maps=new Map(recipe.outputs.map(key=>[key,validate(data.get(basename(key)),files[key])]))
  return {tiles,maps,layout}
}

export async function profileTiles(home,surface){
  return surface.surfaceFit?(await readFittedMaterials(home,surface)).tiles:nativeTiles(surface)
}

export async function freezeMaterials(surface){
  if(surface.surfaceFit)throw Error('Materials already fitted')
  const {headEnd}=surface,hash=topology(surface)
  const tiles=nativeTiles(surface),layout=digest(packedLayout(surface,tiles))
  const data=new Map([['face.bin',tileBytes(tiles.face)],['body.bin',tileBytes(tiles.body)]])
  for(const [key,map] of await bakeProfileMaps(surface))data.set(basename(key),validate(map,files[key]))
  return async function saveMaterials(home,updated){
    if(!updated.surfaceFit||headEnd!==updated.headEnd||hash!==topology(updated))
      throw Error('Fitted material topology changed')
    const dir=folder(home),repo=await realpath(new URL('../..',import.meta.url))
    if(dir.startsWith(repo+'/')||await realpath(dirname(dir))!==dirname(dir))throw Error('Choose a private material directory')
    await mkdir(dir,{mode:0o700})
    const write=(name,raw)=>writeFile(join(dir,name),raw,{flag:'wx',mode:0o600})
    const hashes={}
    for(const [name,raw] of data){
      hashes[name]=digest(raw)
      await write(name,raw)
    }
    await write('manifest.json',JSON.stringify({version:1,topology:hash,headEnd,layout,hashes}))
    await readFittedMaterials(home,updated)
    return {layout,headCorners:headEnd,bodyCorners:updated.triangles.length-headEnd,maps:recipe.outputs.length}
  }
}
