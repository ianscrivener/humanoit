// glTF 2.0 sparse VEC3 accessors avoid carrying millions of zeroes for
// lower-body vertices in a morph target that moves a single eyelid.
const align4=n=>Math.ceil(n/4)*4
const word=(a,i)=>new DataView(a.buffer,a.byteOffset,a.byteLength).getUint32(i,true)
export function chunks(a){
  const n=word(a,12),start=n+28
  if(word(a,0)!==0x46546c67||word(a,4)!==2||word(a,8)!==a.length||word(a,16)!==0x4e4f534a||word(a,start-4)!==0x004e4942||word(a,start-8)+start!==a.length)throw Error('Invalid binary glTF output.')
  const json=JSON.parse(new TextDecoder().decode(a.subarray(20,20+n)))
  return {json,bin:a.subarray(start)}
}
export function writeGlb(json,bin,extra=[]){
  // Append aligned views directly to the output without copying the entire
  // textured avatar into an intermediate buffer.
  const b=extra.reduce((n,view)=>n+align4(view.byteLength),align4(bin.byteLength))
  if(extra.length)json.buffers[0].byteLength=b
  const str=new TextEncoder().encode(JSON.stringify(json)),n=align4(str.length)
  const out=new Uint8Array(n+28+b),v=new DataView(out.buffer)
  const put=(k,value)=>v.setUint32(k,value,true)
  put(0,0x46546c67);put(4,2);put(8,out.length);put(12,n);put(16,0x4e4f534a)
  out.set(str,20);out.fill(32,20+str.length,20+n)
  put(n+20,b);put(n+24,0x004e4942);out.set(bin,28+n)
  let offset=28+n+align4(bin.byteLength)
  for(const view of extra){
    out.set(view,offset)
    offset+=align4(view.byteLength)
  }
  return out
}
// PNG encoding finishes in arbitrary order. Put image data in the order
// of its first use, moving only image slots. Samplers, texture sources,
// accessors, sparse targets and extra data keep their original indices.
function orderImages(images,views,contents){
  const ids=[...new Set(images.map(i=>i.bufferView).filter(Number.isInteger))]
  const slots=ids.slice().sort((a,b)=>a-b)
  const move=new Map(ids.map((id,i)=>[id,slots[i]]))
  const entries=ids.map(i=>[views[i],contents[i]])
  for(const [i,slot] of slots.entries()){
    views[slot]=entries[i][0]
    contents[slot]=entries[i][1]
  }
  for(const image of images)if(move.has(image.bufferView))image.bufferView=move.get(image.bufferView)
}

export function sparseRows(data){
  const writer=data.length/3>65535?Uint32Array:Uint16Array
  let active=0
  for(let i=0;i<data.length;i+=3)if(data[i]||data[i+1]||data[i+2])active++
  active=Math.max(active,1)
  if(active*(12+writer.BYTES_PER_ELEMENT)>=data.byteLength)return
  const indices=new writer(active),values=new Float32Array(active*3)
  for(let i=0,j=0;i<data.length;i+=3)if(data[i]||data[i+1]||data[i+2]){
    indices[j]=i/3
    values[3*j]=data[i];values[3*j+1]=data[i+1];values[3*j+2]=data[i+2];j++
  }
  return {indices,values,componentType:writer===Uint32Array?5125:5123}
}

export function compactGlb(bytes,{orderTextures=false,posed=false,restoreImages}={}){
  const {json,bin}=chunks(bytes)
  const views=json.bufferViews
  const contents=views.map(q=>bin.subarray(q.byteOffset||0,(q.byteOffset||0)+q.byteLength))
  restoreImages?.(json,contents)
  if(orderTextures&&json.images?.length)orderImages(json.images,views,contents)
  if(posed)return repack(json,contents,new Map())
  // glTF skinning is in world space. Keep skinned meshes at scene level so
  // importers never expect a parent transform to change a bound vertex.
  const scene=json.scenes[json.scene||0]
  for(const id of scene.nodes.slice()){
    const root=json.nodes[id]
    if(root.matrix||root.translation||root.rotation||root.scale||!root.children)continue
    const skins=root.children.filter(i=>json.nodes[i].skin!=null)
    if(!skins.length)continue
    root.children=root.children.filter(i=>json.nodes[i].skin==null)
    if(!root.children.length)delete root.children
    scene.nodes.push(...skins)
    scene.name=root.name
  }
  const ids=new Set()
  for(const mesh of json.meshes)for(const p of mesh.primitives)for(const target of p.targets||[])for(const id of Object.values(target))ids.add(id)
  for(const id of ids){
    const a=json.accessors[id],k=a.bufferView,v=views[k]
    if(a.type!=='VEC3'||a.componentType!==5126||!v||a.byteOffset||v.byteStride&&v.byteStride!==12||v.byteLength!==a.count*12)continue
    const data=new Float32Array(bin.buffer,bin.byteOffset+(v.byteOffset||0),3*a.count)
    const rows=sparseRows(data)
    if(!rows)continue
    const {indices,values,componentType}=rows
    a.sparse={count:indices.length,indices:{bufferView:k,componentType},values:{bufferView:views.length}}
    delete a.bufferView;delete a.byteOffset
    views[k]={buffer:0,byteLength:indices.byteLength}
    views.push({buffer:0,byteLength:values.byteLength})
    contents[k]=new Uint8Array(indices.buffer)
    contents.push(new Uint8Array(values.buffer))
  }
  // All tracks of the same clip often share time samples. Reuse identical
  // input accessors and keep original view numbering for textures and skins.
  const clocks=new Map(),aliases=new Map()
  for(const animation of json.animations||[])for(const sampler of animation.samplers){
    const id=sampler.input,a=json.accessors[id],k=a.bufferView
    const data=contents[k],key=[a.count,a.min?.[0],a.max?.[0]].join('/')
    const earlier=clocks.get(key)
    if(earlier===undefined){clocks.set(key,k);continue}
    if(k!==earlier&&data.length===contents[earlier].length&&data.every((v,j)=>v===contents[earlier][j]))aliases.set(k,earlier)
  }
  return repack(json,contents,aliases)
}
function repack(json,contents,aliases){
  const views=json.bufferViews
  let size=0
  for(const [i,v] of views.entries()){
    if(aliases.has(i))continue
    v.byteOffset=size;size+=align4(v.byteLength)
  }
  for(const [i,k] of aliases)views[i].byteOffset=views[k].byteOffset
  const compact=new Uint8Array(size)
  for(const [i,arr] of contents.entries())if(!aliases.has(i))compact.set(arr,views[i].byteOffset)
  json.buffers[0].byteLength=size
  return writeGlb(json,compact)
}
