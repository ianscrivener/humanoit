import {direct,readComponent} from '../character/direct.js'
import {readRuntime} from '../epic/package-reader.js'
export const HEAD=24049,JOINTS=870,TEETH=4246,EYE=770,LASH=2144
export const LEFT=HEAD+TEETH,RIGHT=LEFT+EYE,LIDS=RIGHT+EYE
export async function readHead({bytes,onProgress=()=>{},signal}={}){
  onProgress(0)
  const db=direct?await readComponent('face',signal):await readArchive(bytes,onProgress,signal)
  return configure(db)
}
async function readArchive(bytes,onProgress,signal){
  const raw=bytes?new Uint8Array(bytes.buffer??bytes,bytes.byteOffset??0,bytes.byteLength):
    await readRuntime('head/model-v1.bin',{signal,onProgress:p=>onProgress(.74*p)})
  onProgress(.75)
  const buf=globalThis.DecompressionStream?
    await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer():
    (await import('fflate')).gunzipSync(raw).buffer
  const view=new DataView(buf)
  if(view.getUint32(0)!==0x46414345)throw Error('Invalid face model signature')
  const size=view.getUint32(4,true),offset=8+((size+3)&~3)
  const db=JSON.parse(new TextDecoder().decode(new Uint8Array(buf,8,size)))
  const types={f4:Float32Array,u4:Uint32Array,u2:Uint16Array,i2:Int16Array,u1:Uint8Array}
  if(db.version!==1||db.patches.length!==22)throw Error('Unsupported face model version')
  onProgress(.87)
  for(const [key,[type,pos,count]] of Object.entries(db.tables)){
    db[key]=new types[type](buf,offset+pos,count)
  }
  return db
}
function configure(db){
  if(db.native.length!==(LIDS+LASH)*3||(db.symmetry?.size??db.mirror?.length)!==HEAD)throw Error('Incompatible template dimensions')
  db.strongest=new Uint8Array(HEAD)
  const best=new Float32Array(HEAD)
  for(const [index,p] of db.patches.entries()){
    p.index=index;p.ids=db[p.id+'Ids'];p.weights=db[p.id+'Weights']
    p.pca=db[p.id+'Pca'];p.quant=db[p.id+'PcaScale']
    p.row=new Int32Array(HEAD).fill(-1)
    for(let i=0;i<p.ids.length;i++){
      const v=p.ids[i]-JOINTS
      if(v<0||v>=HEAD)continue
      p.row[v]=i
      if(p.weights[i]>best[v]){best[v]=p.weights[i];db.strongest[v]=index}
    }
  }
  db.byName=Object.fromEntries(db.patches.map(p=>[p.id,p]))
  db.best=best
  return db
}
