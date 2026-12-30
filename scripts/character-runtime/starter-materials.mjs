import {readFile,writeFile,mkdir,realpath} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {homedir} from 'node:os'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import {readMountedFile,validate} from '../../services/package-store.mjs'
import inventory from '../../services/pack-files.json' with {type:'json'}
import {maskNames,authoredMask} from '../../src/portrait/mask-source.js'
import {paintChart} from '../../src/character/paint-transfer.js'
import {exportSurface} from '../../src/character/export-surface.js'
import {nativeTiles} from './native-surface.mjs'
import {transferPlan} from './transfer.mjs'
import {loadIsolated} from './isolated.mjs'

process.umask(0o077)
const [home,source]=process.argv.slice(2)
const review=await realpath(join(homedir(),'Humanoit/PrivateAssets/Review'))
for(const path of [home,source])assert.ok((await realpath(path)).startsWith(review+'/'))
const {body:b}=await loadIsolated(home)
const folder=join(home,'PrivateAssets/Materials')
await mkdir(folder)
const files={}
async function save(name,data){
  await writeFile(join(folder,name),data,{flag:'wx'})
  files[name]=createHash('sha256').update(data).digest('hex')
}
async function read(name,Type){
  const raw=await readFile(join(source,name+'.bin'))
  return new Type(raw.buffer,raw.byteOffset,raw.length/Type.BYTES_PER_ELEMENT)
}
const uv=await read('uv',Float32Array)
const legacy=await read('indices',Uint32Array)
const baseIndex=await read('baseIndex',Uint32Array)
// Align the old paint chart to the independently generated surface.
const {quads:faces}=exportSurface(legacy,baseIndex.length,0)
const tex=Uint32Array.from(baseIndex,(_,i)=>i)
const {indices}=paintChart({faces,vertex:baseIndex,tex,uv},b.triangles,0,b.triangles.length,0)
const {face,body}=nativeTiles(b)
const chart={indices:indices.subarray(0,b.headEnd),uv}
const convert=transferPlan(chart,face,2048)
for(const name of maskNames){
  const {data,channels}=convert(await authoredMask(name))
  assert.ok(data.some(v=>v))
  await save('makeup-'+name+'.gz',gzipSync(Buffer.concat([Buffer.from([channels]),data]),{level:2}))
}
const key='Addons/footsie2-profile/complexion.bin'
const bytes=validate(await readMountedFile(key),inventory[key])
const before=[],after=[]
for(let i=b.headEnd;i<indices.length;i+=3){
  if(!indices.subarray(i,i+3).some(v=>b.base[baseIndex[v]*3+1]<21))continue
  for(let j=i;j<i+3;j++){before.push(indices[j]);after.push(body.indices[j-b.headEnd])}
}
const crop=(x,y)=>1-y<1/3?[Math.min(1,Math.max(0,3*x-1)),2.5*(1-y)]:[x,.75+.75*(2/3-y)]
const plan=transferPlan({indices:before,uv:uv.map((x,i)=>i%2?x:x-1)},{indices:after,uv:body.uv},2048,2,crop)
await save('foot.gz',gzipSync(plan({size:1024,channels:4,data:bytes},128).data,{level:2}))
await save('lining.bin',Buffer.from(Uint32Array.from(Array.from({length:b.headEnd/3},(_,i)=>i).filter(i=>
  indices.subarray(3*i,3*i+3).every(v=>Math.abs(uv[2*v]-.5)>.22&&uv[2*v+1]>.84)&&
  indices.subarray(3*i,3*i+3).some(v=>{
    const k=3*baseIndex[v]
    return Math.abs(b.base[k])<5&&Math.abs(b.base[k+1]-153.5)<5&&b.base[k+2]<12
  }))).buffer))
await writeFile(join(folder,'manifest.json'),JSON.stringify(files,null,2),{flag:'wx'})
console.log('Prepared',Object.keys(files).length,'material files')
