// Synthetic packages in the layout the reader expects. Nothing here comes from
// a real character, and the "compression" is not a real one.
import {zipSync,strToU8} from 'fflate'
import {blake3} from '../../src/metahuman/blake3.js'
import {bodyMagic,faceCounts,vertices,bones,writeBodyState,writeFaceState} from '../../src/state/binary.js'

export class Out{
  parts=[];length=0
  raw(a){this.parts.push(a);this.length+=a.length;return this}
  num(method,size,value){const a=new Uint8Array(size);new DataView(a.buffer)[method](0,value,true);return this.raw(a)}
  u8(n){return this.num('setUint8',1,n)}
  u16(n){return this.num('setUint16',2,n)}
  i32(n){return this.num('setInt32',4,n)}
  u32(n){return this.num('setUint32',4,n>>>0)}
  f32(n){return this.num('setFloat32',4,n)}
  i64(n){return this.num('setBigInt64',8,BigInt(n))}
  u64(n){return this.num('setBigUint64',8,BigInt(n))}
  string(s){
    if(!s)return this.i32(0)
    return this.i32(s.length+1).raw(strToU8(s)).u8(0)
  }
  done(){
    const a=new Uint8Array(this.length)
    let p=0
    for(const part of this.parts){a.set(part,p);p+=part.length}
    return a
  }
}

// Compressed buffer containers and the matching decompressor. A "compressed"
// block is a short digest, shorter than the bytes it stands for.
export const rawHash=blake3
const packed=new Map()
const key=(data,size)=>size+':'+Buffer.from(data).toString('hex')
function pack(raw){
  if(raw.length<2)return raw
  const out=rawHash(raw).slice(0,Math.min(32,raw.length>>1))
  packed.set(key(out,raw.length),raw.slice())
  return out
}
// asIs: numbers of the blocks to store without compression.
export function container(raw,{method=3,exponent=18,asIs=[]}={}){
  const size=2**exponent,count=method?Math.ceil(raw.length/size):0
  const blocks=Array.from({length:count},(_,i)=>{
    const block=raw.subarray(i*size,(i+1)*size)
    return asIs.includes(i)?block:pack(block)
  })
  const stored=method?blocks.reduce((n,b)=>n+4+b.length,0):raw.length
  const a=new Uint8Array(64+stored),v=new DataView(a.buffer)
  v.setUint32(0,0xb7756362)
  a.set([method,method?3:0,0,method?exponent:0],8)
  v.setUint32(12,method?count:1)
  v.setBigUint64(16,BigInt(raw.length))
  v.setBigUint64(24,BigInt(a.length))
  a.set(rawHash(raw),32)
  if(!method){a.set(raw,64);return a}
  let p=64+4*count
  blocks.forEach((b,i)=>{v.setUint32(64+4*i,b.length);a.set(b,p);p+=b.length})
  return a
}
export function decompress({blocks,rawSize}){
  const out=new Uint8Array(rawSize)
  let p=0
  for(const block of blocks){
    const raw=packed.get(key(block.data,block.rawSize))
    if(!raw)throw Error('unknown block')
    out.set(raw,p);p+=block.rawSize
  }
  return out
}

// Property descriptions: [type tree, flags, writer of the value].
export const int=n=>[['IntProperty'],0,w=>w.i32(n)]
export const bool=b=>[['BoolProperty'],b?16:0,()=>{}]
export const float=n=>[['FloatProperty'],0,w=>w.f32(n)]
export const enumValue=(type,value)=>[['ByteProperty',[type]],0,(w,p)=>p.name(w,value)]
export const struct=(type,props)=>[['StructProperty',[type]],0,(w,p)=>p.props(w,props)]
export const nameValue=value=>[['NameProperty'],0,(w,p)=>p.name(w,value)]
export const soft=path=>[['SoftObjectProperty'],0,(w,p)=>w.i32(p.soft(path))]
// A hard reference to an object of another package, '/Mount/Asset.Asset'.
export const object=path=>[['ObjectProperty'],0,(w,p)=>w.i32(path?p.object(path):0)]
export const color=(R,G,B,A=1)=>[['StructProperty',['LinearColor']],8,w=>{for(const n of [R,G,B,A])w.f32(n)}]
// id: 32 hex digits.
export const guid=id=>[['StructProperty',['Guid']],8,w=>w.raw(Uint8Array.from(Buffer.from(id,'hex')))]
// A native connection to an export, counted from 1, or 0. A material input also
// has a constant, written by value, and the flag which says whether it counts.
export const wire=(node,{type='ExpressionInput',output=0,mask,value,used=false}={})=>[['StructProperty',[type]],8,w=>{
  w.i32(node).i32(output).raw(new Uint8Array(8)).i32(mask?1:0)
  for(let i=0;i<4;i++)w.i32(mask?.includes(i)?1:0)
  if(value){w.i32(used?1:0);value(w)}
}]
export const list=items=>[['ArrayProperty',[items[0]?.[0]??['StructProperty',['None']]]],0,(w,p)=>{
  w.i32(items.length)
  for(const item of items)item[2](w,p)
}]
export const map=(key,value,entries)=>[['MapProperty',[key,value]],0,(w,p)=>{
  w.i32(0).i32(entries.length)
  for(const [k,v] of entries){p.name(w,k);v[2](w,p)}
}]
export const itemStruct=item=>struct('EditorOnlyAssetReference',{Asset:soft(item),AssetIdentifier:soft(item)})

// exports: [{cls, name, props, records:[payload|null], guid, control, junk, tail}];
// a record is {raw, data, id, size, method, exponent, missing, virtual}. A
// property may carry {index, extension} as a fourth element for its flag bits.
// A name written as [text, number] has that number.
export function asset({exports,custom=[],ue5=1017,flags=0,extraPayloads=[],trailerVersion=2}){
  const names=[],softPaths=[],payloads=[...extraPayloads]
  const classes=[...new Set(exports.map(e=>e.cls))]
  // Imports after those of the classes: [class, name, outer].
  const linked=[]
  const link=(cls,name,outer)=>{
    let i=linked.findIndex(x=>x[1]===name&&x[2]===outer)
    if(i<0)i=linked.push([cls,name,outer])-1
    return -1-classes.length-i
  }
  const p={
    object(path){
      const [folder,name]=path.split('.')
      return link('Object',name,link('Package',folder,0))
    },
    index(s){if(!names.includes(s))names.push(s);return names.indexOf(s)},
    name(w,s){const [base,number]=Array.isArray(s)?s:[s,0];w.i32(p.index(base)).i32(number)},
    soft(path){if(!softPaths.includes(path))softPaths.push(path);return softPaths.indexOf(path)},
    type(w,[name,inner=[]]){
      p.name(w,name);w.i32(inner.length)
      for(const t of inner)p.type(w,typeof t==='string'?[t]:t)
    },
    props(w,props){
      for(const [key,[type,bits,write,more={}]] of Object.entries(props)){
        const value=new Out()
        write(value,p)
        p.name(w,key);p.type(w,type)
        w.i32(value.length).u8(bits)
        if(bits&1)w.i32(more.index??0)
        if(bits&2)w.raw(new Uint8Array(16))
        if(bits&4){
          w.u8(more.extension??0)
          if(more.extension&2)w.raw(new Uint8Array(5))
        }
        w.raw(value.done())
      }
      p.name(w,'None')
    }
  }
  const bodies=exports.map(e=>{
    const w=new Out()
    // junk: bytes of an export before its properties start.
    const scriptStart=e.junk??0
    w.raw(new Uint8Array(scriptStart).fill(255)).u8(e.control??0)
    if(e.control&2)w.u8(1)
    p.props(w,e.props??{})
    const scriptEnd=w.length
    if(e.guid)w.i32(1).raw(new Uint8Array(16))
    else w.i32(0)
    for(const record of e.records??[]){
      if(!record){w.u32(0x200).raw(new Uint8Array(36)).i64(0);continue}
      const id=record.id??rawHash(record.raw).subarray(0,20),size=record.size??record.raw.length
      w.u32(0x200).raw(new Uint8Array(16)).raw(id).i64(size)
      const known=payloads.some(x=>Buffer.from(x.id).equals(id))
      if(!record.missing&&!known)payloads.push({id,data:record.data??container(record.raw,record),size,virtual:record.virtual})
    }
    if(e.tail)w.raw(e.tail)
    return {bytes:w.done(),scriptStart,scriptEnd}
  })
  const imports=new Out()
  for(const [cls,name,outer] of [...classes.map(cls=>['Class',cls,0]),...linked]){
    p.name(imports,'/Script/CoreUObject');p.name(imports,cls);imports.i32(outer);p.name(imports,name)
    p.name(imports,'None');imports.i32(0)
  }
  const exportNames=exports.map(e=>p.index(e.name))
  const softTable=new Out()
  for(const path of softPaths){
    const [pkg,name,sub='']=path.split(/[.:]/)
    p.name(softTable,pkg);p.name(softTable,name);softTable.string(sub)
  }
  const nameTable=new Out()
  for(const name of names)nameTable.string(name).u32(0)
  const summary=offsets=>{
    const w=new Out().u32(0x9e2a83c1).i32(-9).i32(864).i32(522).i32(ue5).i32(0)
    // Since 5.6 a saved hash and the header size come before the versions.
    if(ue5>=1016)w.raw(new Uint8Array(20)).i32(0)
    w.i32(custom.length)
    for(const [guid,version] of custom){for(const n of guid)w.u32(n);w.i32(version)}
    if(ue5<1016)w.i32(0)
    w.string('/Game/Fixture').u32(flags)
    w.i32(names.length).i32(offsets[0]).i32(softPaths.length).i32(offsets[1]).string('').i32(0).i32(0)
    return w.i32(exports.length).i32(offsets[3]).i32(classes.length+linked.length).i32(offsets[2]).done()
  }
  const start=summary([0,0,0,0]).length
  const at=[start,start+nameTable.length]
  at.push(at[1]+softTable.length)
  at.push(at[2]+imports.length)
  let offset=at[3]+112*exports.length
  const table=new Out()
  exports.forEach((e,i)=>{
    table.i32(-1-classes.indexOf(e.cls)).i32(0).i32(0).i32(0).i32(exportNames[i]).i32(0).u32(0)
    table.i64(bodies[i].bytes.length).i64(offset).raw(new Uint8Array(52)).i64(bodies[i].scriptStart).i64(bodies[i].scriptEnd)
    offset+=bodies[i].bytes.length
  })
  const file=new Out().raw(summary(at)).raw(nameTable.done()).raw(softTable.done()).raw(imports.done()).raw(table.done())
  for(const body of bodies)file.raw(body.bytes)
  if(payloads.length){
    // Version 1 added the access mode of an entry, version 2 its flags; version 0
    // has one more byte in the header.
    const v=trailerVersion,entry=44+(v>=1?1:0)+(v>=2?4:0)
    const start=file.length,headerLength=28+(v<1?1:0)+entry*payloads.length
    const dataLength=payloads.reduce((n,x)=>n+x.data.length,0)
    file.u64(0xd1c43b2e80a5f697n).u32(v).u32(headerLength).i64(dataLength)
    if(v<1)file.u8(0)
    file.i32(payloads.length)
    let p=0
    for(const {id,data,size,virtual} of payloads){
      file.raw(id).i64(p).i64(data.length).i64(size)
      if(v>=2)file.u16(0).u16(0)
      if(v>=1)file.u8(virtual?1:0)
      p+=data.length
    }
    for(const {data} of payloads)file.raw(data)
    file.u64(0x29bfca045138de76n).u64(file.length-start+20-8).u32(0x9e2a83c1)
  }
  return file.done()
}

export function png(width=4,height=4){
  const a=new Uint8Array(33),v=new DataView(a.buffer)
  a.set([137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82])
  v.setUint32(16,width);v.setUint32(20,height)
  return a
}

const floats=(w,n,fill=0)=>w.raw(new Uint8Array(new Float32Array(n).fill(fill).buffer))
const matrix=(w,rows,cols,fill)=>floats(w.u32(rows).u32(cols),rows*cols,fill)
export function body5({version=5,controls=8,targets=[],deltas=true,joints=true,posed=true,translation=[1,2,3],scale=1,floor=false,type=18}={}){
  const w=new Out().u32(bodyMagic).u32(version).u32(5).raw(strToU8('0.0.1'))
  matrix(w,controls,1,.5)
  w.u32(targets.length).u32(0)
  for(const [name,value] of targets)w.u32(name.length).raw(strToU8(name)).f32(value)
  matrix(w,3,deltas?vertices:0,.25)
  matrix(w,3,joints?bones:0,.125)
  matrix(w,3,vertices,10)
  matrix(w,3,posed?bones:0,20)
  w.u32(3).u32(1)
  for(const x of translation)w.f32(x)
  return w.f32(scale).u8(floor).u8(type).done()
}

// A body in a current layout, 15 unless changed.
export function body15(changes={}){
  const zero=n=>new Float32Array(n)
  return writeBodyState({version:15,gui:zero(580),targets:[],v:zero(3*vertices),j:zero(3*bones),seam:zero(0),
    positions:zero(3*vertices),joints:zero(3*bones),axes:zero(9*bones),delta:1,floor:false,locks:[],faceBlend:1,
    faceState:null,scale:1,evaluatePose:false,type:18,...changes})
}

export function face(version=1){
  const patches=faceCounts.map(([modes])=>({scale:1,center:new Float32Array(3),quaternion:[0,0,0,1],weights:new Float32Array(modes),offsets:new Float32Array(0)}))
  const bytes=writeFaceState({version:version===3?3:2,patches,points:new Float32Array(3*30705),markers:[],factor:1,symmetry:true,evaluateBody:true,orientation:0,normals:new Float32Array(0),lods:[]})
  if(version!==2&&version!==3)new DataView(bytes.buffer).setUint32(4,version,true)
  return bytes
}

export const characterGuid=[0x0c5db848,0x021757ce,0x0c42843e,0x0ca16973]
export const faceSlots=['Basecolor','Basecolor_Animated_CM1','Basecolor_Animated_CM2','Basecolor_Animated_CM3',
  'Normal','Normal_Animated_WM1','Normal_Animated_WM2','Normal_Animated_WM3','Cavity']

export function textureAsset({width=4,height=4,stored=new Uint8Array(width*height*4),compression='TSCF_None',format='TSF_BGRA8',settings,payload={},
  source={},props:extra={},spare=[],name='Map'}={}){
  const Source={SizeX:int(width),SizeY:int(height),Format:enumValue('ETextureSourceFormat',format),
    CompressionFormat:enumValue('ETextureSourceCompressionFormat',compression),...source}
  const props={Source:struct('TextureSource',Source),...extra}
  if(settings)props.CompressionSettings=enumValue('TextureCompressionSettings',settings)
  const payloads=[stored,...spare].map(raw=>({id:rawHash(raw).subarray(0,20),data:container(raw,payload),size:raw.length}))
  return asset({exports:[{cls:'Texture2D',name,props}],extraPayloads:payloads})
}

export const path=name=>'/Game/Characters/Hero/Hero/'+name+'.'+name
const slotMap=(type,slots)=>map(['EnumProperty',[type]],['SoftObjectProperty'],
  Object.entries(slots).map(([slot,target])=>[type+'::'+slot,soft(target.startsWith('/')?target:path(target))]))

export const bodySlots=['Body_Basecolor','Body_Normal','Body_Cavity','Body_Underwear_Basecolor','Body_Underwear_Normal',
  'Body_Underwear_Mask','Chest_Basecolor','Chest_Normal','Chest_Cavity','Chest_Underwear_Basecolor','Chest_Underwear_Normal']

export const textureSet=({face={},body={}}={})=>struct('SkinTextureSet',{
  Face:slotMap('EFaceTextureType',face),Body:slotMap('EBodyTextureType',body)})
// structured: the item as the struct of 5.8. external: it is a wardrobe item of
// its own.
export const selection=(slot,item,{structured=false,external=false}={})=>struct('SlotSelection',{
  Selection:struct('PipelineSlotSelection',{SlotName:nameValue(slot),SelectedItem:struct('PaletteItemKey',{
    PrincipalAssetOrExternalWardrobeItem:structured?itemStruct(item):soft(item),
    ...external&&{bReferencesExternalWardrobeItem:bool(true)}})})})

// skin replaces the properties of SkinSettings, props adds other properties of
// the character, instance replaces the properties of its instance.
export function characterAsset({states={},dna={},synthesized={},overrides={},enabled=true,selections={},
  version=1,guid=false,records:change,skin,props:extra={},instance,instanceClass='MetaHumanCharacterInstance',
  tail,...options}={}){
  const record=raw=>raw?{raw}:null
  const stored=slot=>synthesized[slot]?{raw:synthesized[slot],method:0}:null
  const records=[record(states.face),record(dna.face),record(states.body),record(dna.body),
    ...faceSlots.map(stored),...(version>=1?bodySlots.map(stored):[])]
  change?.(records)
  const props={SkinSettings:struct('SkinSettings',skin??{bEnableTextureOverrides:bool(enabled),TextureOverrides:textureSet(overrides)}),...extra}
  const choices=Object.entries(selections).map(([slot,item])=>selection(slot,item))
  return asset({...options,custom:[[characterGuid,version]],exports:[
    {cls:'MetaHumanCharacter',name:'Hero',props,records,guid,tail},
    {cls:instanceClass,name:'DefaultInstance',props:instance??{SlotSelections:list(choices)}}
  ]})
}

export const manifest=(changes={},details={})=>({name:'Hero',assetType:'Character',
  assetData:{objectPath:'/Game/Characters/Hero/Hero.Hero'},...changes,
  details:{bIsEditableCharacter:true,engineVersion:'5.6',...details}})

// Damages one entry of a ZIP and leaves its CRC32 as it was. data: the number
// of a packed byte to flip. size and packed: sizes to declare, in the central
// and in the local header.
export function damaged(bytes,name,{data,size,packed}){
  const out=bytes.slice(),v=new DataView(out.buffer)
  const named=(at,length)=>v.getUint16(at+length,true)===name.length&&
    Buffer.from(out.subarray(at+(length===28?46:30),at+(length===28?46:30)+name.length)).toString()===name
  let at=0
  while(!(v.getUint32(at,true)===0x02014b50&&named(at,28)))at++
  const local=v.getUint32(at+42,true)
  if(data!==undefined)out[local+30+v.getUint16(local+26,true)+v.getUint16(local+28,true)+data]^=1
  for(const [value,central,near] of [[packed,20,18],[size,24,22]])if(value!==undefined){
    v.setUint32(at+central,value,true)
    v.setUint32(local+near,value,true)
  }
  return out
}

// The same ZIP with its directory described by ZIP64 end records.
export function zip64(bytes){
  const end=bytes.length-22,v=new DataView(bytes.buffer,bytes.byteOffset)
  const count=v.getUint16(end+10,true),length=v.getUint32(end+12,true),start=v.getUint32(end+16,true)
  const wide=new Out().u32(0x06064b50).u64(44).u16(45).u16(45).u32(0).u32(0).u64(count).u64(count).u64(length).u64(start)
    .u32(0x07064b50).u32(0).u64(end).u32(1).done()
  const last=bytes.slice(end),view=new DataView(last.buffer)
  view.setUint16(8,0xffff,true);view.setUint16(10,0xffff,true)
  view.setUint32(12,0xffffffff,true);view.setUint32(16,0xffffffff,true)
  return new Out().raw(bytes.subarray(0,end)).raw(wide).raw(last).done()
}

export function archive(files,info=manifest()){
  return zipSync({...(info?{'Manifest.json':strToU8(typeof info==='string'?info:JSON.stringify(info))}:{}),...files},{level:0})
}

export function character({textures={},info,files={},...options}={}){
  const entries={'Hero.uasset':characterAsset(options),...files}
  for(const [name,texture] of Object.entries(textures))entries['Hero/'+name+'.uasset']=textureAsset(texture)
  return archive(entries,info)
}
