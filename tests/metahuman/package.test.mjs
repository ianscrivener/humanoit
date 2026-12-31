import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8,zipSync} from 'fflate'
import {openPackage} from '../../src/metahuman/package.js'
import {archive,manifest,character,damaged,zip64} from './fixture.mjs'

const one={'Hero.uasset':new Uint8Array(8)}
const rejects=(bytes,reason)=>assert.throws(()=>openPackage(bytes),reason)

test('a valid package lists its entries and unpacks one at a time',()=>{
  const out=openPackage(character({textures:{T_D:{}}}))
  assert.equal(out.character,'Hero.uasset')
  assert.equal(out.name,'Hero')
  assert.equal(out.engineVersion,'5.6')
  assert(out.files.has('Hero/T_D.uasset'))
  assert.equal(out.read('Hero/T_D.uasset').length,out.files.get('Hero/T_D.uasset'))
  assert.throws(()=>out.read('Hero/none.uasset'),/missing entry/)
})

test('a byte order mark in the manifest is accepted and local paths are not kept',()=>{
  const out=openPackage(archive(one,'\ufeff'+JSON.stringify(manifest({assetData:{objectPath:'/Users/someone/x'}}))))
  assert(!JSON.stringify({...out,files:[...out.files]}).includes('someone'))
})

test('every other kind of package is refused with a reason',()=>{
  rejects(archive(one,manifest({assetType:'CharacterAssembly'})),/assembled characters are not supported/)
  rejects(archive(one,manifest({assetType:'SkeletalClothing'})),/clothing/)
  rejects(archive(one,manifest({assetType:'OutfitClothing'})),/clothing/)
  rejects(archive(one,manifest({assetType:'Groom'})),/hair/)
  rejects(archive(one,manifest({assetType:'constructor'})),/unknown asset type/)
  rejects(archive(one,manifest({},{bIsEditableCharacter:false})),/not editable/)
  rejects(archive({...one,'Other.uasset':new Uint8Array(8)}),/several assets/)
  rejects(archive(one,manifest({},{numUniqueCharacters:2})),/several assets/)
  rejects(archive({'Hero/T.uasset':new Uint8Array(8)}),/no character asset/)
  rejects(archive(one,null),/no Manifest/)
  rejects(archive(one,'{broken'),/unreadable Manifest/)
  rejects(archive(one,' '.repeat(2**20+1)),/manifest size/)
})

test('unsafe and duplicate entry names are refused',()=>{
  for(const name of ['../x.uasset','Hero/../../x','/etc/x','Hero\\x','C:/x','Hero//x','./x'])
    rejects(archive({...one,[name]:strToU8('x')}),/unsafe entry path/)
  rejects(archive({...one,'hero.uasset':new Uint8Array(1)}),/duplicate entry/)
})

// Changes one number of the central directory record of the asset, which
// follows that of the manifest.
const edited=(bytes,offset,value,method='setUint32')=>{
  const out=bytes.slice(),v=new DataView(out.buffer)
  let at=0,found=0
  while(found<2)if(v.getUint32(at++,true)===0x02014b50)found++
  v[method](at-1+offset,value,true)
  return out
}

test('the character folder comes from the object path of the root file',()=>{
  const folder=objectPath=>openPackage(archive(one,manifest({assetData:{objectPath}}))).folder
  assert.equal(folder('/Game/A/HERO.Hero'),'/game/a/')
  for(const path of ['/Game/A/Other.Other','/Game/A/Hero.Other','Hero.Hero','/Game/A/Hero',undefined,5])assert.equal(folder(path),null)
})

test('a single entry above its limit, a short entry and unreadable data are refused',()=>{
  const bytes=archive(one)
  // Above the limit of one entry, below the limit of the whole.
  assert.throws(()=>openPackage(edited(bytes,24,400*2**20)),/unpacked size/)
  const short=openPackage(edited(bytes,24,100))
  assert.throws(()=>short.read('Hero.uasset'),/damaged entry/)
  const unknown=openPackage(edited(bytes,10,99,'setUint16'))
  assert.throws(()=>unknown.read('Hero.uasset'),/MetaHuman package · unreadable archive/)
  assert.throws(()=>openPackage(new Uint8Array(100)),/MetaHuman package · unreadable archive/)
})

// The entry 'Hero.uasset' of an archive, with a changed data byte or with a
// declared size in both of its headers. size(real) gives the new size.
const body=new Uint8Array(600).map((_,i)=>i%7)
const zipped=level=>zipSync({'Manifest.json':strToU8(JSON.stringify(manifest())),'Hero.uasset':body},{level})

test('a flipped byte and a wrong declared size are refused, stored and deflated',()=>{
  for(const level of [0,6]){
    const bytes=zipped(level)
    assert.deepEqual(openPackage(bytes).read('Hero.uasset'),body)
    const read=change=>()=>openPackage(damaged(bytes,'Hero.uasset',change)).read('Hero.uasset')
    assert.throws(read({data:level?5:300}),/damaged entry|unreadable archive/,'level '+level)
    for(const size of [599,100,0])assert.throws(read({size}),/damaged entry/,level+': '+size)
    assert.throws(read({size:601}),/damaged entry/)
  }
  // Both sizes of a stored entry made smaller: only the CRC32 tells.
  const short=openPackage(damaged(zipped(0),'Hero.uasset',{size:100,packed:100}))
  assert.throws(()=>short.read('Hero.uasset'),/damaged entry/)
})

test('an intact archive with a ZIP comment or with ZIP64 end records opens',()=>{
  for(const level of [0,6]){
    const bytes=zipped(level)
    for(const length of [1,100,65535]){
      const out=new Uint8Array(bytes.length+length)
      out.set(bytes)
      new DataView(out.buffer).setUint16(bytes.length-2,length,true)
      assert.deepEqual(openPackage(out).read('Hero.uasset'),body)
    }
    assert.deepEqual(openPackage(zip64(bytes)).read('Hero.uasset'),body)
  }
})

test('a damaged central directory is an unreadable archive',()=>{
  const bytes=zipped(0),end=bytes.length-22
  for(const [offset,value] of [[end+16,0],[end+16,bytes.length-10],[end+16,0xffffffff]]){
    const out=bytes.slice()
    new DataView(out.buffer).setUint32(offset,value,true)
    rejects(out,/MetaHuman package · unreadable archive/)
  }
})

test('damaged and oversized archives are refused',()=>{
  const bytes=archive(one)
  rejects(bytes.subarray(0,bytes.length-30),/zip|MetaHuman/i)
  rejects(new Uint8Array(0),/archive size/)
  const huge=bytes.slice(),v=new DataView(huge.buffer)
  let at=0
  while(v.getUint32(at,true)!==0x02014b50)at++
  v.setUint32(at+24,0x40000000,true)
  rejects(huge,/unpacked size/)
  rejects(archive(Object.fromEntries(Array.from({length:600},(_,i)=>['Hero/'+i,new Uint8Array(1)]))),/unpacked size/)
})
