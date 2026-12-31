// Uncooked Unreal 5.4+ asset packages: name, import and export tables, tagged
// properties, editor bulk data records and the payload trailer at the end of
// the file. Everything is located through those tables, never by searching.
const packageTag=0x9e2a83c1,headerTag=0xd1c43b2e80a5f697n,footerTag=0x29bfca045138de76n
const completeTypeNames=1012,softPathList=1008,savedHash=1016,filterEditorOnly=0x80000000
const inTrailer=0x200,virtualized=1
const text=new TextDecoder(),wide=new TextDecoder('utf-16le')
const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged asset · '+label)}
const hex=bytes=>Array.from(bytes,x=>x.toString(16).padStart(2,'0')).join('')

// Limits for hostile files: the characters of a name and of a soft path,
// elements of one array, set or map, values decoded from one asset, unread
// properties named in one asset, the length of the path naming a property, and
// the bytes of all byte arrays kept from one asset. Also the nodes of one
// property type, of which real types have a handful. With links also the
// imported objects which properties of one asset name.
export const maxName=1024,maxSoftPath=4096,maxTypeNodes=32
export const maxItems=65536,maxValues=2**19,maxNamed=256,maxPath=512,maxBlobBytes=4*2**20,maxRefs=65536

class Cursor{
  constructor(bytes,pos=0,end=bytes.length){
    check(pos>=0&&pos<=end&&end<=bytes.length,'offset out of range')
    this.a=bytes;this.v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);this.pos=pos;this.end=end
  }
  get left(){return this.end-this.pos}
  at(n){
    const p=this.pos
    check(Number.isSafeInteger(n)&&n>=0&&p+n<=this.end,'truncated data')
    this.pos+=n
    return p
  }
  u8(){return this.a[this.at(1)]}
  i32(){return this.v.getInt32(this.at(4),true)}
  u32(){return this.v.getUint32(this.at(4),true)}
  f32(){return this.v.getFloat32(this.at(4),true)}
  f64(){return this.v.getFloat64(this.at(8),true)}
  u64(){return this.v.getBigUint64(this.at(8),true)}
  i64(){const n=Number(this.v.getBigInt64(this.at(8),true));check(Number.isSafeInteger(n),'large number');return n}
  bytes(n){const p=this.at(n);return this.a.subarray(p,p+n)}
  sub(n){const p=this.at(n);return new Cursor(this.a,p,p+n)}
  count(max){const n=this.i32();check(n>=0&&n<=max,'count');return n}
  // max counts characters without the final zero.
  string(max=Infinity){
    const n=this.i32(),size=n<0?-2*n:n
    check(size<=1<<16&&Math.abs(n)-1<=max,'string length')
    const bytes=this.bytes(size)
    return (n<0?wide:text).decode(bytes.subarray(0,Math.max(0,size-(n<0?2:1))))
  }
}

function name(pkg,c){
  const index=c.i32(),number=c.i32()
  check(index>=0&&index<pkg.names.length&&number>=0,'name index')
  return pkg.names[index]+(number?'_'+(number-1):'')
}

function trailer(a){
  const out=new Map()
  if(a.length<20)return out
  const foot=new Cursor(a,a.length-20)
  if(foot.u64()!==footerTag)return out
  const length=foot.i64()
  check(foot.u32()===packageTag,'trailer end')
  const c=new Cursor(a,a.length-length,a.length-20),start=c.pos
  check(c.u64()===headerTag,'trailer header')
  const version=c.u32(),headerLength=c.u32(),dataLength=c.i64()
  check(version<=2,'trailer version')
  if(version<1)c.u8()
  const data=start+headerLength,count=c.count(1024)
  check(dataLength>=0&&data+dataLength<=a.length-20,'trailer length')
  for(let i=0;i<count;i++){
    const id=hex(c.bytes(20)),offset=c.i64(),size=c.i64(),rawSize=c.i64()
    if(version>=2)c.at(4)
    if(version>=1&&c.u8()!==0)continue
    check(offset>=0&&size>=0&&offset+size<=dataLength,'payload offset')
    out.set(id,{offset:data+offset,size,rawSize})
  }
  return out
}

function softName(pkg,c){
  const asset=name(pkg,c),object=name(pkg,c),sub=c.string()
  // Checked before the parts are joined.
  check(asset.length+object.length+sub.length+(sub?2:1)<=maxSoftPath,'soft path length')
  return asset+'.'+object+(sub?':'+sub:'')
}

// links: also keep the whole import entries and, for every property which names
// an imported object, its package index. Only then can objectPath follow them.
export function readPackage(a,{links=false}={}){
  const c=new Cursor(a)
  check(c.u32()===packageTag,'not an asset package')
  const legacy=c.i32()
  check(legacy===-8||legacy===-9,'package version')
  c.at(8)
  const ue5=c.i32()
  check(ue5>=completeTypeNames,'saved by an engine older than 5.4')
  c.at(4)
  if(ue5>=savedHash)c.at(24)
  const custom=new Map()
  for(let i=c.count(256);i>0;i--){
    const key=[c.u32(),c.u32(),c.u32(),c.u32()].join()
    custom.set(key,c.i32())
  }
  if(ue5<savedHash)c.at(4)
  c.string()
  check(!(c.u32()&filterEditorOnly),'cooked package')
  const names=[c.count(200000),c.i32()]
  const soft=ue5>=softPathList?[c.count(20000),c.i32()]:[0,0]
  c.string()
  c.at(8)
  const exports=[c.count(10000),c.i32()],imports=[c.count(10000),c.i32()]
  // Property values decoded, bytes of byte arrays copied and unread properties
  // named so far, and the exports read.
  const pkg={a,ue5,custom,trailer:trailer(a),spent:0,copied:0,named:0,read:new Map()}
  let t=new Cursor(a,names[1])
  pkg.names=Array.from({length:names[0]},()=>{const s=t.string(maxName);t.at(4);return s})
  t=new Cursor(a,soft[0]?soft[1]:0)
  pkg.softPaths=Array.from({length:soft[0]},()=>softName(pkg,t))
  t=new Cursor(a,imports[1])
  // imports has the object names. With links, importTable has the class, outer
  // and name of each: outer is negative for another import, positive for an
  // export and 0 for a package. linked counts the refs stored so far.
  if(links){pkg.importTable=[];pkg.linked=0}
  pkg.imports=Array.from({length:imports[0]},()=>{
    const e=t.sub(40)
    e.at(8)
    if(!links){
      e.at(12)
      return name(pkg,e)
    }
    const item={className:name(pkg,e),outer:e.i32(),name:name(pkg,e)}
    pkg.importTable.push(item)
    return item.name
  })
  t=new Cursor(a,exports[1])
  pkg.exports=Array.from({length:exports[0]},()=>{
    const e=t.sub(112)
    const classIndex=e.i32();e.at(12)
    const item={classIndex,name:name(pkg,e)};e.at(4)
    item.size=e.i64();item.offset=e.i64();e.at(52)
    item.scriptStart=e.i64();item.scriptEnd=e.i64()
    check(item.size>=0&&item.offset>=0&&item.offset+item.size<=a.length,'export range')
    check(item.scriptStart>=0&&item.scriptStart<=item.size,'export properties')
    return item
  })
  for(const item of pkg.exports){
    const k=item.classIndex
    item.cls=k<0?pkg.imports[-1-k]:k>0?pkg.exports[k-1]?.name:'Class'
    check(item.cls!==undefined,'export class')
  }
  return pkg
}

// The full path of an imported object, /Mount/Folder/Asset.Asset, by its
// negative package index, for a package read with links. Undefined when an outer
// of it is not an import.
export function objectPath(pkg,index){
  const parts=[]
  for(let k=index;k!==0;){
    const item=k<0?pkg.importTable[-1-k]:undefined
    // The length also ends a loop of outers.
    if(!item||parts.length>=16)return
    parts.unshift(item.name)
    k=item.outer
  }
  // The package, its object, then one ':' before what is inside the object.
  const [asset,object,...inner]=parts
  if(asset)return asset+(object?'.'+object:'')+(inner.length?':'+inner.join('.'):'')
}

// tree counts the nodes of the whole type. Without that limit the children of
// each level multiply. The size follows the type, so such a property cannot be
// skipped and the file is refused.
function typeName(pkg,c,depth,tree={nodes:0}){
  check(++tree.nodes<=maxTypeNodes,'property type with more than '+maxTypeNodes+' parts')
  const type={name:name(pkg,c)},count=c.i32()
  check(count>=0&&count<8&&depth<8,'property type')
  type.inner=Array.from({length:count},()=>typeName(pkg,c,depth+1,tree))
  return type
}

const floats=(names,read)=>c=>Object.fromEntries(names.split('').map(n=>[n,c[read]()]))
const structs={
  LinearColor:floats('RGBA','f32'),Vector:floats('XYZ','f64'),Vector2D:floats('XY','f64'),
  Vector3f:floats('XYZ','f32'),Vector2f:floats('XY','f32'),IntPoint:floats('XY','i32'),
  Color:c=>{const [B,G,R,A]=c.bytes(4);return {R,G,B,A}},
  Vector4:floats('XYZW','f64'),Guid:c=>hex(c.bytes(16))
}
const numbers={IntProperty:'i32',UInt32Property:'u32',FloatProperty:'f32',DoubleProperty:'f64',Int64Property:'i64'}

// Joins the parts of a property path. A path longer than maxPath is cut and ends
// with an ellipsis; a longer string is never built from it.
function joined(...parts){
  let out=''
  for(const part of parts){
    if(out.length+part.length>maxPath)return (out+part.slice(0,maxPath)).slice(0,maxPath-1)+'…'
    out+=part
  }
  return out
}
const spend=(pkg,n)=>pkg.spent+n<=maxValues&&(pkg.spent+=n,true)
function items(pkg,n){
  check(n<=maxItems,'more than '+maxItems+' elements')
  check(spend(pkg,n),'too many values')
  return n
}

// A connection between material expressions, which the engine stores natively:
// the export and its output, the input name and a channel mask. An input of a
// material also has a constant which counts only when its flag is set.
function wire(pkg,c,constant){
  const k=c.i32()
  check(k>=-pkg.imports.length&&k<=pkg.exports.length,'expression index')
  const out={node:k>0?k:0,output:c.i32()}
  c.at(8)
  const masked=c.i32(),channels=[c.i32(),c.i32(),c.i32(),c.i32()]
  if(masked)out.mask=[0,1,2,3].filter(i=>channels[i])
  if(constant){
    const used=c.i32(),value=constant(c)
    if(used)out.constant=value
  }
  return out
}
const vector=n=>c=>Array.from({length:n},()=>c.f32())
const fromSrgb=x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4
// The colour constant is four linear floats, or one sRGB FColor where the value
// has only four bytes. Either way three linear numbers come out.
function colourConstant(c){
  if(c.left>=16)return vector(4)(c).slice(0,3)
  const [B,G,R]=c.bytes(4)
  return [R,G,B].map(x=>fromSrgb(x/255))
}
const wireStructs={
  ExpressionInput:(pkg,c)=>wire(pkg,c),
  ScalarMaterialInput:(pkg,c)=>wire(pkg,c,vector(1)),
  Vector2MaterialInput:(pkg,c)=>wire(pkg,c,vector(2)),
  VectorMaterialInput:(pkg,c)=>wire(pkg,c,vector(3)),
  ColorMaterialInput:(pkg,c)=>wire(pkg,c,colourConstant)
}

// Returns undefined for property types this reader does not need. at is the
// full name of the property.
function decode(pkg,type,c,native,depth,at){
  check(depth<16,'property nesting')
  const kind=type.name
  if(Object.hasOwn(numbers,kind))return c[numbers[kind]]()
  if(kind==='BoolProperty')return !!c.u8()
  if(kind==='NameProperty'||kind==='EnumProperty'||kind==='ByteProperty'&&type.inner.length)return name(pkg,c)
  if(kind==='ByteProperty')return c.u8()
  if(kind==='StrProperty')return c.string()
  if(kind==='ObjectProperty'){
    const k=c.i32()
    if(k<0&&pkg.log.refs){
      check(pkg.linked<maxRefs,'more than '+maxRefs+' references')
      pkg.linked++
      pkg.log.refs.set(at,k)
    }
    return k<0?pkg.imports[-1-k]:k>0?pkg.exports[k-1]?.name:null
  }
  if(kind==='SoftObjectProperty')return softPath(pkg,c)
  if(kind==='StructProperty'){
    const struct=type.inner[0]?.name
    if(struct==='SoftObjectPath')return softPath(pkg,c)
    if(pkg.wired&&Object.hasOwn(wireStructs,struct))return wireStructs[struct](pkg,c)
    if(Object.hasOwn(structs,struct))return structs[struct](c)
    // The reference of a wardrobe item is tagged although its type says native.
    return native&&struct!=='EditorOnlyAssetReference'?undefined:tagged(pkg,c,depth+1,at)
  }
  if(kind==='ArrayProperty'||kind==='SetProperty'){
    check(type.inner.length===1,'property type')
    if(kind==='SetProperty'&&c.i32()!==0)return
    const count=c.count(c.left),out=[]
    // A byte array is one block instead of a number per byte. It is a copy, so
    // that the values do not keep the whole file in memory.
    if(type.inner[0].name==='ByteProperty'&&!type.inner[0].inner.length){
      const view=c.bytes(count)
      check(pkg.copied+count<=maxBlobBytes,'byte arrays above '+maxBlobBytes/2**20+' MiB')
      pkg.copied+=count
      return new Uint8Array(view)
    }
    items(pkg,count)
    for(let i=0;i<count;i++){
      const value=decode(pkg,type.inner[0],c,native,depth+1,joined(at,'[',String(i),']'))
      if(value===undefined)return
      out.push(value)
    }
    return out
  }
  if(kind==='MapProperty'){
    check(type.inner.length===2,'property type')
    if(c.i32()!==0)return
    const count=items(pkg,c.count(c.left)),out=[]
    for(let i=0;i<count;i++){
      const key=decode(pkg,type.inner[0],c,false,depth+1,at)
      if(typeof key!=='string')return
      const value=decode(pkg,type.inner[1],c,false,depth+1,joined(at,'[',key,']'))
      if(value===undefined)return
      out.push([key,value])
    }
    return Object.fromEntries(out)
  }
}

function softPath(pkg,c){
  if(!pkg.softPaths.length)return
  const k=c.i32()
  check(k>=0&&k<pkg.softPaths.length,'soft path index')
  return pkg.softPaths[k]
}

// A property that cannot be decoded is skipped by its stored size and named.
function tagged(pkg,c,depth,path){
  const out=[]
  for(;;){
    const key=name(pkg,c)
    if(key==='None')return Object.fromEntries(out)
    const type=typeName(pkg,c,0),size=c.i32(),flags=c.u8()
    const index=flags&1?c.i32():0
    if(flags&2)c.at(16)
    if(flags&4&&c.u8()&2)c.at(5)
    const body=c.sub(size)
    const label=index?key+'['+index+']':key,at=path?joined(path,'.',label):joined(label)
    let value,reason='too many values'
    if(spend(pkg,1))try{
      value=type.name==='BoolProperty'?!!(flags&16):decode(pkg,type,body,!!(flags&8),depth,at)
      reason='property type '+type.name+' is not read'
      // A value that does not use its stored size was not understood.
      if(value!==undefined&&body.left){value=undefined;reason=body.left+' bytes are left after the value'}
    }catch(e){reason=e.message}
    if(value!==undefined)out.push([label,value])
    else if(pkg.named<maxNamed){pkg.named++;pkg.log.unread.push({path:at,reason})}
    else pkg.log.more++
  }
}

// Properties of an export, the position where its native data starts, and the
// properties that were not read: unread names them up to maxNamed in the asset,
// more counts the others. With links, refs has the package index of every
// imported object a property names, by the full name of the property, see
// objectPath.
export function readProperties(pkg,item){
  let out=pkg.read.get(item)
  if(out)return out
  const c=new Cursor(pkg.a,item.offset+item.scriptStart,item.offset+item.size)
  const control=c.u8()
  check(!(control&~2),'serialization control')
  if(control&2)c.u8()
  const log=pkg.log={unread:[],more:0,...pkg.importTable&&{refs:new Map()}}
  const values=tagged(pkg,c,0,'')
  pkg.read.set(item,out={values,end:c.pos,...log})
  return out
}

const wiredViews=new WeakMap()
// Like readProperties, with the connections between material expressions as
// {node, output, mask, constant}, node being the number of an export, counted
// from 1, or 0. It has its own cache and limits, so that ordinary reading of the
// same package is unchanged.
export function readWired(pkg,item){
  let view=wiredViews.get(pkg)
  if(!view)wiredViews.set(pkg,view={...pkg,spent:0,copied:0,named:0,linked:0,read:new Map(),wired:true})
  return readProperties(view,item)
}

// Native data of an object: an optional object id, then the records in the
// order its class writes them.
export function readRecords(pkg,item,count){
  const c=new Cursor(pkg.a,readProperties(pkg,item).end,item.offset+item.size)
  const guid=c.i32()
  check(guid===0||guid===1,'object id')
  if(guid)c.at(16)
  const records=Array.from({length:count},()=>{
    const flags=c.u32()
    check(flags&inTrailer,'payload layout')
    c.at(16)
    const id=hex(c.bytes(20)),size=c.i64()
    check(size>=0,'payload size')
    return {flags,id,size}
  })
  return {records,left:c.left,tail:c.bytes(c.left)}
}

// The stored (still compressed) bytes of a record.
export function readPayload(pkg,record){
  const entry=pkg.trailer.get(record.id)
  check(entry&&!(record.flags&virtualized),'the payload is not stored in the file')
  check(entry.rawSize===record.size,'payload size mismatch')
  return pkg.a.subarray(entry.offset,entry.offset+entry.size)
}
