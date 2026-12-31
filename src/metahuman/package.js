// A .mhpkg file is a ZIP with a manifest and Unreal asset packages. Only the
// editable character kind is read. Entries are unpacked one at a time.
import {unzipSync} from 'fflate'

export const limits={archive:1024**3,entries:512,entry:384*2**20,total:1024**3,manifest:2**20}

// A worker holds the full archive while reading it. Require an explicit
// memory estimate before allowing large files, including on direct imports.
export function packageSizeRefusal(size,deviceMemory=globalThis.navigator?.deviceMemory){
  if(size>256e6&&(!Number.isFinite(deviceMemory)||deviceMemory<8))
    return 'This device may not have enough memory for this package. Choose a .mhpkg file up to 256 MB.'
  if(size>limits.archive)return 'This package is too large. Choose a .mhpkg file up to 1 GiB.'
}

const refused={
  CharacterAssembly:'assembled characters are not supported',
  SkeletalClothing:'clothing packages are not supported',
  OutfitClothing:'clothing packages are not supported',
  Groom:'hair packages are not supported'
}
const check=(ok,label)=>{if(!ok)throw Error('Unsupported or damaged MetaHuman package · '+label)}
const unsafe=name=>/(^|\/)\.{1,2}(\/|$)|^\/|\/\/|[\\:\0]/.test(name)

const crcTable=Uint32Array.from({length:256},(_,i)=>{
  for(let j=0;j<8;j++)i=(i>>>1)^(i&1?0xedb88320:0)
  return i
})
function crc32(data){
  let c=~0
  for(let i=0;i<data.length;i++)c=crcTable[(c^data[i])&255]^(c>>>8)
  return ~c>>>0
}

// The ZIP library does not give the CRC32 of an entry, so it is read from the
// central directory here. Each call returns that of the next record. The
// directory is found the way the library finds it, ZIP64 records included.
function checksums(input){
  // Bytes outside the input count as zero.
  const number=(at,size)=>{
    let n=0
    for(let i=size-1;i>=0;i--)n=n*256+(input[at+i]??0)
    return n
  }
  let end=input.length-22
  while(end>=0&&number(end,4)!==0x06054b50)end--
  let at=number(end+16,4)
  if(number(end-20,4)===0x07064b50){
    const wide=number(end-12,8)
    if(number(wide,4)===0x06064b50)at=number(wide+48,8)
  }
  return ()=>{
    check(at+46<=input.length&&number(at,4)===0x02014b50,'unreadable archive')
    const crc=number(at+16,4)
    at+=46+number(at+28,2)+number(at+30,2)+number(at+32,2)
    return crc
  }
}

// An entry is returned only when it has the sizes and the CRC32 which the
// central directory gives for it. The ZIP library checks neither.
export function openPackage(input){
  check(input instanceof Uint8Array&&input.length>0&&input.length<=limits.archive,'archive size')
  const files=new Map(),checks=new Map(),seen=new Set()
  let total=0,nextChecksum
  // The wording of the ZIP library is not passed on.
  const unzip=filter=>{
    try{return unzipSync(input,{filter})}
    catch(e){
      if(e.message.startsWith('Unsupported'))throw e
      return check(false,'unreadable archive')
    }
  }
  unzip(entry=>{
    const name=entry.name,size=Math.max(entry.size,entry.originalSize)
    // The library asks about every record, in the order of the directory.
    const crc=(nextChecksum??=checksums(input))()
    check(!unsafe(name),'unsafe entry path')
    check(!seen.has(name.toLowerCase()),'duplicate entry')
    seen.add(name.toLowerCase())
    total+=size
    check(seen.size<=limits.entries&&size<=limits.entry&&total<=limits.total,'unpacked size')
    if(!name.endsWith('/')){
      files.set(name,entry.originalSize)
      checks.set(name,crc)
    }
    return false
  })
  const read=name=>{
    check(files.has(name),'missing entry')
    const out=unzip(entry=>entry.name===name)[name]
    check(out?.length===files.get(name)&&crc32(out)===checks.get(name),'damaged entry')
    return out
  }
  check(files.has('Manifest.json'),'no Manifest.json')
  check(files.get('Manifest.json')<=limits.manifest,'manifest size')
  let manifest
  try{manifest=JSON.parse(new TextDecoder().decode(read('Manifest.json')))}catch{check(false,'unreadable Manifest.json')}
  const kind=manifest?.assetType,details=manifest?.details??{}
  check(kind==='Character',Object.hasOwn(refused,kind)?refused[kind]:'unknown asset type')
  check(details.bIsEditableCharacter===true,'the character is not editable (assembled characters are not supported)')
  const roots=[...files.keys()].filter(name=>!name.includes('/')&&name.endsWith('.uasset'))
  check(roots.length<=1&&!(details.numUniqueCharacters>1),'packages with several assets are not supported')
  check(roots.length===1,'no character asset')
  // The engine folder of the character file, /Game/…/ for an asset /Game/…/Hero.Hero,
  // in lower case. Other files of the package are found from it.
  const at=/^(\/.*\/)([^/.]+)\.([^/.]+)$/.exec(String(manifest.assetData?.objectPath).toLowerCase())
  const folder=at&&at[2]===at[3]&&roots[0].slice(0,-7).toLowerCase()===at[2]?at[1]:null
  return {files,read,folder,character:roots[0],name:String(manifest.name??roots[0].slice(0,-7)).slice(0,128),
    engineVersion:String(details.engineVersion??'').slice(0,32),grooms:details.bContainsGrooms===true,clothing:details.bContainsClothing===true}
}
