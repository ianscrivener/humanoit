// Reads an editable MetaHuman Character package into states, the textures which
// a project can take, settings and a report with one entry for every part.
// Nothing is applied to a scene: in the report, use 'applied' means the part is
// the one chosen to be used.
import {openPackage} from './package.js'
import {readPackage,readProperties,readRecords,readPayload} from './uasset.js'
import {readCompressed,maxRawSize} from './compressed.js'
import {readState} from './states.js'
import {textureInfo,checkTexture,decodeTexture,sourceField} from './texture.js'
import {blake3} from './blake3.js'

export const faceSlots=['Basecolor','Basecolor_Animated_CM1','Basecolor_Animated_CM2','Basecolor_Animated_CM3',
  'Normal','Normal_Animated_WM1','Normal_Animated_WM2','Normal_Animated_WM3','Cavity']
export const bodySlots=['Body_Basecolor','Body_Normal','Body_Cavity','Body_Underwear_Basecolor','Body_Underwear_Normal',
  'Body_Underwear_Mask','Chest_Basecolor','Chest_Normal','Chest_Cavity','Chest_Underwear_Basecolor','Chest_Underwear_Normal']
// The texture slots with a place in a project. No other texture is unpacked.
export const mapSlots={Basecolor:'mapFaceBaseColor',Normal:'mapFaceNormal',
  Body_Basecolor:'mapBodyBaseColor',Body_Normal:'mapBodyNormal'}
export const notCarried='Not carried over by this import.'
// The synthesized body color has no skin tone yet, so it is never drawn.
export const noBodyColour="The file has no finished body color. Humanoit's own body skin is used "+
  'and its tone can differ from the face.'
const replaced='The file also holds a generated version of this map. The texture it names is used instead.'
const unusable='The file names another texture for this slot, which could not be used.'
const groomSlots=['Hair','Eyebrows','Eyelashes','Beard','Mustache','Peachfuzz']
// The most items of clothing which are listed for reading.
const maxGarments=16
const groups=[['EFaceTextureType',faceSlots,'Face'],['EBodyTextureType',bodySlots,'Body']]
// The order of the texture records, after those of the states and the DNA.
const textureOrder=[...faceSlots,...bodySlots]
// Unreal 5.8 renamed the class of the instance.
const instanceClasses=['MetaHumanCharacterInstance','MetaHumanInstance']
// Custom version of the character class. 1 added body textures, later ones only
// append data after them.
const characterVersion=[0x0c5db848,0x021757ce,0x0c42843e,0x0ca16973].join(),newestVersion=3
const png=[137,80,78,71,13,10,26,10]
// Bytes kept for one result, and the largest payloads: a synthesized PNG and a
// Creator state, whose readers refuse anything above this.
const maxResult=512*2**20,maxPng=64*2**20,maxState=6e6
const plain=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&!ArrayBuffer.isView(v)
const object=v=>plain(v)?v:{}
const filled=v=>Array.isArray(v)?v.length>0:plain(v)?Object.values(v).some(filled):![undefined,null,'None','None.None'].includes(v)
const check=(ok,label)=>{if(!ok)throw Error('Unsupported MetaHuman character · '+label)}
// Assets of Epic's own content are not in a package. Engine paths are matched
// without regard to case.
const epic=path=>/^\/metahuman/i.test(path)

function openCharacter(bytes){
  const asset=readPackage(bytes)
  const found=asset.exports.filter(e=>e.cls==='MetaHumanCharacter')
  check(found.length===1,'expected one character, found '+found.length)
  const version=asset.custom.get(characterVersion)
  check(version>=0&&version<=newestVersion,'character data version '+(version??'is missing'))
  const bodyCount=version>=1?bodySlots.length:0
  const {records,left,tail}=readRecords(asset,found[0],4+faceSlots.length+bodyCount)
  check(version>1||!left,'unexpected data after the textures')
  // Versions 2 and 3 end with one and two counts, zero when they add nothing.
  const extra=version>1&&(tail.length>4*(version-1)||tail.some(x=>x))
  return {asset,properties:readProperties(asset,found[0]),records,version,extra}
}

// Returns only data which matches the hash of its buffer.
async function unpack(file,record,decompress){
  const out=await readCompressed(readPayload(file,record),decompress,Math.min(record.size,maxRawSize))
  check(out.data.length===record.size,'payload size mismatch')
  const id=Array.from(out.rawHash.subarray(0,20),x=>x.toString(16).padStart(2,'0')).join('')
  check(id===record.id,'payload id mismatch')
  // The id is compared with the header only. Data which the decompressor did
  // not verify is hashed here.
  if(out.checked!==true){
    const digest=blake3(out.data)
    check(digest.every((x,i)=>x===out.rawHash[i]),'payload checksum mismatch')
  }
  return out
}

function pngSize(data){
  check(data.length>24&&png.every((x,i)=>data[i]===x),'the synthesized texture is not a PNG')
  const v=new DataView(data.buffer,data.byteOffset,data.byteLength),width=v.getUint32(16),height=v.getUint32(20)
  check(width>0&&height>0&&width<=8192&&height<=8192,'synthesized texture size')
  return {png:data,width,height}
}

// Overrides name assets by engine path. A file of the package is at the same
// path from the folder of the character, without regard to case.
function locate(folder,names,path){
  if(epic(path))return {read:'needs-epic',reason:'The texture is an Epic asset.'}
  if(!folder)return {read:'unread',reason:'The location of the file is not determined.'}
  const at=path.split('.')[0].toLowerCase()
  const entry=at.startsWith(folder)&&names.get(at.slice(folder.length)+'.uasset')
  return entry?{entry}:{read:'absent',reason:'The file is not in the package.'}
}

const note=(...list)=>list.filter(Boolean).join('; ')||undefined

// decompress: see compressed.js. onTexture receives each decoded texture in
// turn. When it is given, the pixels are not kept in the result. budget is the
// most bytes of payloads and pixels kept.
export async function readMetaHuman(bytes,{decompress,onTexture,budget=maxResult}={}){
  const archive=openPackage(bytes)
  const {asset,properties,records,version,extra}=openCharacter(archive.read(archive.character))
  const settings=properties.values
  const report=[],warnings=[]
  const add=(part,read,use,source,reason,deviation)=>report.push({part,read,use,source,reason,deviation})
  const addUnread=({unread,more},source)=>{
    for(const {path,reason} of unread)add(path,'unread','not-applied',source,reason)
    if(more)add('properties','unread','not-applied',source,more+' more properties were not read.')
  }
  // textures is keyed by the path in the archive, as slots[slot].texture is.
  // slots has only the slots with a synthesized picture or an override to use.
  const result={name:archive.name,engineVersion:archive.engineVersion,settings,cannotAssemble:null,
    states:{face:null,body:null},synthesized:{},textures:Object.create(null),slots:{},garmentItems:[],report,warnings}

  let held=0
  const room=size=>check(held+size<=budget,'the result would pass '+Math.round(budget/2**20)+' MiB')
  // Records of the character that name one payload share it.
  const payloads=new Map()
  async function payload(record,limit,over){
    check(record.size<=limit,over)
    readPayload(asset,record)
    let out=payloads.get(record.id)
    if(!out){
      room(record.size)
      out=unpack(asset,record,decompress).then(value=>{held+=value.data.length;return value})
      payloads.set(record.id,out)
    }
    const value=await out
    check(value.data.length===record.size,'payload size mismatch')
    return value
  }

  for(const [index,kind,part] of [[0,'face','state'],[1,'face','dna'],[2,'body','state'],[3,'body','dna']]){
    const record=records[index],label=kind+' '+part
    if(!record.size){add(label,'absent','not-applied','character');continue}
    if(part==='dna'){
      add(label,'unread','not-applied','character',result.states[kind]?'The state is used, not the DNA.':'DNA is not used.')
      continue
    }
    try{
      const out=await payload(record,maxState,'a state above 6 MB is not read')
      const data=readState(kind,out.data)
      result.states[kind]={version:data.version,bytes:out.data,data}
      add(label,'read','applied','character, version '+data.version)
    }catch(e){add(label,'unread','not-applied','character',e.message)}
  }
  // A character needs both states. Textures are not required.
  result.cannotAssemble=note(...report.filter(r=>r.part.endsWith(' state')&&r.read!=='read')
    .map(r=>r.part+': '+(r.reason??'not in the file')))??null

  const decoded=new Map()
  async function texture(entry){
    let out=decoded.get(entry)
    if(out)return out
    decoded.set(entry,out={read:'unread'})
    try{
      const file=readPackage(archive.read(entry))
      const item=file.exports.find(e=>e.cls==='Texture2D')
      check(item,'no texture in '+entry)
      const {values,unread,more}=readProperties(file,item)
      const info=textureInfo(values),lost=unread.map(u=>u.path)
      out.settings=info.settings
      check(!more&&!lost.some(p=>sourceField.test(p)),'the source description was not read')
      checkTexture(info)
      // A plain texture package stores one payload, its source image.
      check(file.trailer.size===1,'expected one payload in '+entry)
      const [[id,{rawSize}]]=file.trailer
      const {width,height,settings,srgb,changed}=info
      check(rawSize===width*height*4,'data size')
      if(!onTexture)room(rawSize)
      const source=await unpack(file,{id,size:rawSize,flags:0},decompress)
      const name=entry.slice(entry.lastIndexOf('/')+1,-7)
      const image={name,entry,width,height,settings,srgb,data:decodeTexture(info,source.data)}
      Object.assign(out,{read:'read',key:entry,deviation:note(
        changed.length&&'texture settings not applied: '+changed.join(', '),
        lost.length&&'unread properties: '+lost.join(', '))})
      if(onTexture){
        try{await onTexture(image)}catch(e){out.refused='The texture was not accepted: '+(e?.message??e)}
        delete image.data
      }else held+=rawSize
      result.textures[entry]=image
    }catch(e){out.reason=e.message}
    return out
  }

  // Engine 5.8 moved the overrides into TextureMaterialOverrides. As in the
  // engine, the old switch turns the new set on, and an old set with any entry
  // replaces the new one.
  const skin=object(settings.SkinSettings),next=object(skin.TextureMaterialOverrides),old=object(skin.TextureOverrides)
  const enabled=skin.bEnableTextureOverrides===true||next.bEnableTextureOverrides===true
  const set=['Face','Body'].some(k=>filled(Object.keys(object(old[k]))))?old:object(next.TextureOverrides)
  const wrong=(v,ok)=>v!==undefined&&!ok(v)
  const mistyped=wrong(settings.SkinSettings,plain)||wrong(skin.TextureMaterialOverrides,plain)||[skin,next].some(s=>
    wrong(s.bEnableTextureOverrides,v=>typeof v==='boolean')||wrong(s.TextureOverrides,plain))
  if(next.bEnableMaterialOverrides===true||filled(next.MaterialOverrides))add('material overrides','unread','not-applied','character',
    next.bEnableMaterialOverrides===true?'Material overrides are not read.':'Material overrides are switched off.')
  const names=new Map(Array.from(archive.files.keys(),name=>[name.toLowerCase(),name]))
  for(const [type,slots,key] of groups){
    // chosen: the overrides to use. named: the slots which have an override.
    const chosen={},named=new Set()
    // Set when the overrides of the group, or their switch, could not be read:
    // the synthesized textures are then not the ones to use.
    const about=new RegExp('^SkinSettings(\\.TextureMaterialOverrides)?(\\.(bEnableTextureOverrides|TextureOverrides(\\.'+key+')?))?$')
    let broken=mistyped||wrong(set[key],plain)||properties.more>0||properties.unread.some(u=>about.test(u.path))
    for(const [full,path] of Object.entries(object(set[key]))){
      if(typeof path!=='string'){broken=true;add(full,'unread','not-applied','character','Not an asset path.');continue}
      if(path==='None.None'||path==='None')continue
      const slot=slots.find(s=>full===type+'::'+s)
      if(!slot){add(full,'unread','not-applied','override: '+path,'Unknown texture slot.');continue}
      named.add(slot)
      // Not opened: there is no place for it.
      if(!Object.hasOwn(mapSlots,slot))continue
      const found=locate(archive.folder,names,path),{entry}=found
      const out=entry?await texture(entry):found
      const source='override: '+(entry??path)
      let mismatch
      // Only a warning: the file decides which slot a texture is in.
      if(enabled&&out.settings&&(out.settings==='TC_Normalmap')!==slot.includes('Normal')){
        const image=entry.slice(entry.lastIndexOf('/')+1,-7)
        mismatch=out.settings==='TC_Normalmap'?'a normal map in a slot that is not for normals':'not a normal map, but in a normal slot'
        warnings.push(image+' is '+mismatch+': '+slot)
      }
      const why=out.reason??out.refused
      const reason=enabled?why:note('Texture overrides are switched off.',why)
      // The winning override is the entry of its slot, added below.
      if(enabled&&out.read!=='absent')chosen[slot]={slot:{source:'override',path,entry,texture:out.key},
        row:[out.read,out.read==='read'&&!out.refused?'applied':'not-applied',source,reason,note(out.deviation,mismatch)]}
      else add(slot,out.read,'not-applied',source,reason,out.deviation)
    }
    const lost=broken?'The texture overrides were not read.':undefined
    for(const slot of slots){
      const record=records[4+textureOrder.indexOf(slot)],made=record?.size>0,bodyColour=slot==='Body_Basecolor'
      if(!Object.hasOwn(mapSlots,slot)){
        add(slot,made||named.has(slot)||broken?'unread':'absent','not-applied','character',notCarried)
      }else if(chosen[slot]){
        const {row}=chosen[slot]
        result.slots[slot]=chosen[slot].slot
        add(slot,...row)
        const applied=row[1]==='applied'
        if(made)add(slot,'unread',applied?'replaced':'not-applied','synthesized',
          applied?replaced:bodyColour?noBodyColour:unusable)
      }else if(made&&(bodyColour||broken)){
        add(slot,'unread','not-applied','synthesized',note(lost,bodyColour&&noBodyColour))
      }else if(made){
        try{
          const out=await payload(record,maxPng,'a synthesized texture above 64 MiB is not read')
          result.synthesized[slot]=pngSize(out.data)
          result.slots[slot]={source:'synthesized'}
          add(slot,'read','applied','synthesized')
        }catch(e){add(slot,'unread','not-applied','synthesized',e.message)}
      // The row of an override has already said so.
      }else if(!named.has(slot)||broken)add(slot,broken?'unread':'absent','not-applied','character',lost)
    }
  }

  add('settings','read','applied','character',undefined,
    properties.unread.length||properties.more?'some properties were not read':undefined)
  addUnread(properties,'character')
  if(extra)add('data after the textures','unread','not-applied','character','Data added by character data version '+version+' is not read.')
  for(const part of ['eyes','teeth'])add(part,'needs-epic','not-applied','character','Meshes and textures are Epic assets. The file only has settings.')
  const selected=new Map()
  // Set when a selection may be missing, so that its slot is not called absent.
  let partial=false
  // Several instances can carry entirely different outfits. Keep reporting
  // every selection, but only fit the sole instance or an unambiguous default.
  const instances=asset.exports.filter(e=>instanceClasses.includes(e.cls))
  const defaults=instances.filter(e=>e.name==='DefaultInstance')
  const wearer=instances.length===1?instances[0]:defaults.length===1?defaults[0]:null
  const outfit=new Map()
  for(const item of instances){
    const source='instance: '+item.name
    try{
      const instance=readProperties(asset,item)
      addUnread(instance,source)
      partial||=instance.more>0||instance.unread.some(u=>u.path.startsWith('SlotSelections'))
      const choices=instance.values.SlotSelections??[]
      check(Array.isArray(choices),'the slot selections are not a list')
      for(const element of choices){
        const choice=element?.Selection
        const slot=choice?.SlotName??'None'
        // A text before 5.8, the Asset of a struct since.
        const picked=choice?.SelectedItem?.PrincipalAssetOrExternalWardrobeItem
        const path=(typeof picked?.Asset==='string'?picked.Asset:picked)??'None'
        if(!plain(element)||typeof slot!=='string'||typeof path!=='string'){
          partial=true
          add('slot selection','unread','not-applied',source,'Unexpected data.')
          continue
        }
        if(slot==='Character'||path==='None'||path==='None.None')continue
        if(!selected.has(slot))selected.set(slot,new Set())
        selected.get(slot).add(path)
        if(item===wearer){
          if(!outfit.has(slot))outfit.set(slot,new Set())
          outfit.get(slot).add(path)
        }
      }
    }catch(e){partial=true;add('slot selections','unread','not-applied',source,e.message)}
  }
  // One entry for every item selected in a slot. garmentItems lists the items of
  // clothing which are not Epic's, for later reading, see readCharacterClothing.
  // The report does not count them as read.
  for(const slot of new Set([...groomSlots,...selected.keys()])){
    if(!selected.has(slot))add(slot,partial?'unread':'absent','not-applied','character')
    else for(const path of selected.get(slot)){
      let reason=notCarried
      if(!groomSlots.includes(slot)&&!epic(path)){
        if(!outfit.get(slot)?.has(path))reason=wearer?'Clothing from another instance was skipped.':
          'Multiple instances have no unique default. Export one character instance with its clothing.'
        else if(result.garmentItems.length<maxGarments)result.garmentItems.push({slot,item:path})
        else reason='Only '+maxGarments+' items of clothing are read.'
      }
      add(slot,'unread','not-applied',path,reason)
    }
  }
  if(archive.grooms)add('packaged hair','unread','not-applied','package','Hair inside the package is not read.')
  if(archive.clothing)add('packaged clothing','unread','not-applied','package','Clothing inside the package is not read.')
  const used=new Set([archive.character,'Manifest.json','FileList.json',...decoded.keys()])
  for(const name of archive.files.keys())if(!used.has(name))add(name,'unread','not-applied','package','The file is not read.')
  return result
}
