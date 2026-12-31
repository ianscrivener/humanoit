import test from 'node:test'
import assert from 'node:assert/strict'
import {strToU8} from 'fflate'
import {readMetaHuman,faceSlots,bodySlots,mapSlots,noBodyColour,notCarried} from '../../src/metahuman/read.js'
import {character,characterAsset,textureAsset,textureSet,selection,archive,manifest,decompress,body5,face,png,path,container,
  struct,soft,list,map,bool,int,float,asset,characterGuid,damaged,rawHash} from './fixture.mjs'

const states={body:body5(),face:face()}
const pixels=new Uint8Array([1,2,3,255,4,5,6,255,7,8,9,255,10,11,12,255])
const textures={T_D:{width:2,height:2,stored:pixels},T_N:{width:2,height:2,stored:pixels,settings:'TC_Normalmap'}}
const synthesized={Basecolor:png(),Normal:png()}
const entries=(out,part)=>out.report.filter(r=>r.part===part)
const only=(out,part)=>{const found=entries(out,part);assert.equal(found.length,1,part);return found[0]}
const full=options=>character({states,textures,synthesized,
  overrides:{face:{Basecolor:'T_D'},body:{Body_Normal:'T_N'}},...options})
const red=n=>new Uint8Array([0,0,n,255])
const tile=n=>textureAsset({width:1,height:1,stored:red(n)})
const hero=(options,files={},info)=>archive({'Hero.uasset':characterAsset(options),...files},info)
const read=(bytes,options={})=>readMetaHuman(bytes,{decompress,...options})
const counting=()=>{const use=o=>{use.calls++;return decompress(o)};use.calls=0;return use}

test('a complete package gives states, textures and one entry per part',async()=>{
  const out=await read(full())
  assert.equal(out.states.body.version,5)
  assert.equal(out.states.face.version,1)
  assert.deepEqual(out.states.body.bytes,states.body)
  assert.deepEqual(out.states.face.bytes,states.face)
  assert.deepEqual(Array.from(out.textures['Hero/T_D.uasset'].data.subarray(0,4)),[3,2,1,255])
  assert.equal(out.textures['Hero/T_N.uasset'].settings,'TC_Normalmap')
  assert.equal(out.textures['Hero/T_N.uasset'].name,'T_N')
  assert.equal(out.textures['Hero/T_N.uasset'].entry,'Hero/T_N.uasset')
  assert.equal(Object.getPrototypeOf(out.textures),null)
  assert.equal(out.slots.Basecolor.source,'override')
  assert.equal(out.slots.Basecolor.texture,'Hero/T_D.uasset')
  assert.equal(out.cannotAssemble,null)
  assert.equal(out.slots.Normal.source,'synthesized')
  assert.equal(out.synthesized.Normal.width,4)
  assert.deepEqual(entries(out,'Basecolor').map(r=>[r.read,r.use]),[['read','applied'],['unread','replaced']])
  assert.deepEqual(out.warnings,[])
  for(const slot of [...faceSlots,...bodySlots])assert(entries(out,slot).length,slot)
  for(const part of ['face state','body state','settings'])assert.equal(only(out,part).read,'read')
  for(const part of ['face dna','body dna','Hair','Eyebrows','Cavity'])assert.equal(only(out,part).read,'absent')
  for(const part of ['eyes','teeth'])assert.equal(only(out,part).read,'needs-epic')
  assert.equal(only(out,'body state').deviation,undefined)
})

test('only the four slots of a project are unpacked, decoded or returned',async()=>{
  const every=Object.fromEntries([...faceSlots,...bodySlots].map((slot,i)=>[slot,png(i+1)]))
  const out=await read(hero({records:records=>[...faceSlots,...bodySlots].forEach((slot,i)=>{
    records[4+i]={raw:every[slot],method:0}
  })}))
  assert.deepEqual(Object.keys(mapSlots),['Basecolor','Normal','Body_Basecolor','Body_Normal'])
  assert.deepEqual(Object.keys(out.synthesized),['Basecolor','Normal','Body_Normal'])
  assert.deepEqual(Object.keys(out.slots),['Basecolor','Normal','Body_Normal'])
  // Every slot takes the picture of its own record.
  for(const [slot,{width}] of Object.entries(out.synthesized))
    assert.equal(width,[...faceSlots,...bodySlots].indexOf(slot)+1,slot)
  for(const slot of [...faceSlots,...bodySlots].filter(slot=>!Object.hasOwn(mapSlots,slot))){
    const row=only(out,slot)
    assert.deepEqual([row.read,row.use,row.reason],['unread','not-applied',notCarried],slot)
  }
  const colour=only(out,'Body_Basecolor')
  assert.deepEqual([colour.read,colour.use,colour.reason],['unread','not-applied',noBodyColour])
})

test('an override of a slot without a place is not opened',async()=>{
  const overrides={face:{Cavity:'T_Broken',Basecolor:'T'},body:{Chest_Basecolor:'T',Body_Cavity:'T'}}
  const use=counting()
  const out=await read(hero({overrides},{'Hero/T.uasset':tile(1),'Hero/T_Broken.uasset':new Uint8Array(3)}),{decompress:use})
  assert.equal(use.calls,1)
  assert.deepEqual(Object.keys(out.textures),['Hero/T.uasset'])
  for(const slot of ['Cavity','Chest_Basecolor','Body_Cavity'])assert.deepEqual([only(out,slot).read,only(out,slot).reason],
    ['unread',notCarried],slot)
  assert.equal(only(out,'Hero/T_Broken.uasset').reason,'The file is not read.')
})

test('one texture file of two slots is decoded once',async()=>{
  const seen=[]
  const out=await read(hero({overrides:{face:{Basecolor:'T'},body:{Body_Basecolor:'T'}}},{'Hero/T.uasset':tile(1)}),
    {onTexture:image=>seen.push(image.name)})
  assert.deepEqual(seen,['T'])
  assert.equal(out.slots.Basecolor.texture,out.slots.Body_Basecolor.texture)
  assert.equal(only(out,'Body_Basecolor').use,'applied')
})

test('intact data is applied without a note, whether the decompressor checks the hash or not',async()=>{
  for(const hashChecked of [false,true]){
    const out=await read(full(),{decompress:async options=>({data:decompress(options),hashChecked})})
    for(const r of out.report)assert.equal(r.deviation,undefined,r.part)
    for(const part of ['face state','body state','Normal'])assert.equal(entries(out,part).at(-1).use,'applied',part)
  }
})

// A container whose data differs from its hash in one byte. at: that byte of
// the unpacked data, which is in a block stored as it is.
const flipped=(raw,options={method:0},at=10)=>{
  const data=container(raw,options)
  data[options.method===0?64+at:64+4*Math.ceil(raw.length/2**options.exponent)+at]^=1
  return data
}
const mismatch=/payload checksum mismatch/

test('a flipped data byte of a state without compression refuses the character',async()=>{
  for(const [index,kind] of [[0,'face'],[2,'body']]){
    const out=await read(character({states,records:r=>{r[index]={raw:states[kind],data:flipped(states[kind])}}}))
    assert.equal(out.states[kind],null)
    assert.match(only(out,kind+' state').reason,mismatch)
    assert.equal(only(out,kind+' state').use,'not-applied')
    assert.match(out.cannotAssemble,mismatch)
  }
})

test('a partly compressed buffer with a flipped stored block is refused',async()=>{
  const raw=states.body,size=2**10
  assert(raw.length>2*size)
  const options={exponent:10,asIs:[0]}
  const record=data=>({raw,data})
  const intact=await read(character({states,records:r=>{r[2]=record(container(raw,options))}}))
  assert.deepEqual([only(intact,'body state').use,only(intact,'body state').deviation],['applied',undefined])
  const out=await read(character({states,records:r=>{r[2]=record(flipped(raw,options))}}),
    {decompress:async input=>({data:decompress(input),hashChecked:true})})
  assert.match(only(out,'body state').reason,mismatch)
  assert.equal(out.states.body,null)
})

test('a synthesized picture and a texture with a flipped byte are refused with the reason',async()=>{
  const picture=png()
  const made=await read(character({states,records:r=>{r[4]={raw:picture,data:flipped(picture,{method:0},30)}}}))
  assert.match(only(made,'Basecolor').reason,mismatch)
  assert.equal(made.synthesized.Basecolor,undefined)
  assert.equal(made.cannotAssemble,null)
  const source=red(1),id=rawHash(source).subarray(0,20)
  const file=data=>asset({exports:[{cls:'Texture2D',name:'Map',props:{Source:struct('TextureSource',
    {SizeX:int(1),SizeY:int(1),Format:[['ByteProperty',['ETextureSourceFormat']],0,(w,p)=>p.name(w,'TSF_BGRA8')]})}}],
    extraPayloads:[{id,data,size:4}]})
  const one=data=>read(hero({states,overrides:{face:{Basecolor:'T'}}},{'Hero/T.uasset':file(data)}))
  const intact=await one(container(source,{method:0}))
  assert.deepEqual([only(intact,'Basecolor').use,only(intact,'Basecolor').deviation],['applied',undefined])
  const broken=await one(flipped(source,{method:0},0))
  assert.match(only(broken,'Basecolor').reason,mismatch)
  assert.deepEqual(Object.keys(broken.textures),[])
  assert.equal(broken.cannotAssemble,null)
})

test('a damaged entry of the archive refuses the character file, and only the slot of a texture',async()=>{
  for(const change of [{data:200},{size:100},{size:100,packed:100}]){
    await assert.rejects(read(damaged(full(),'Hero.uasset',change)),/damaged entry/)
    const out=await read(damaged(full(),'Hero/T_D.uasset',change))
    assert.match(entries(out,'Basecolor')[0].reason,/damaged entry/)
    assert.equal(out.textures['Hero/T_D.uasset'],undefined)
    assert.equal(out.cannotAssemble,null)
    assert.equal(only(out,'Body_Normal').use,'applied')
  }
})

test('textures can be handed over one at a time and are then not kept',async()=>{
  const seen=[]
  const out=await read(full(),{onTexture:image=>{seen.push([image.name,image.data.length])}})
  assert.deepEqual(seen,[['T_D',16],['T_N',16]])
  assert.equal(out.textures['Hero/T_D.uasset'].data,undefined)
})

test('without a usable decompressor every part is still named',async()=>{
  const broken={
    'No decompressor':undefined,
    'wrong size':()=>new Uint8Array(3),
    'Decompression failed · boom':()=>{throw Error('boom')}
  }
  for(const [reason,use] of Object.entries(broken)){
    const out=await readMetaHuman(full(),{decompress:use})
    for(const part of ['face state','body state']){
      assert.equal(only(out,part).read,'unread')
      assert.match(only(out,part).reason,new RegExp(reason))
    }
    assert.equal(out.states.body,null)
    assert.deepEqual(Object.keys(out.textures),[])
    assert.match(out.cannotAssemble,/face state: .*body state: /)
    assert.equal(entries(out,'Basecolor')[0].read,'unread')
    assert.equal(entries(out,'Basecolor')[0].use,'not-applied')
    assert.equal(out.slots.Basecolor.source,'override')
    // Synthesized textures are stored as they are.
    assert.equal(only(out,'Normal').read,'read')
    assert.equal(out.synthesized.Normal.height,4)
  }
})

test('DNA is named from its record and never unpacked',async()=>{
  const dna={face:strToU8('DNA face'),body:strToU8('DNA body')}
  const use=counting()
  const out=await read(character({states,dna}),{decompress:use})
  assert.equal(use.calls,2,'the two states')
  assert.equal(out.dna,undefined)
  for(const kind of ['face','body'])assert.deepEqual([only(out,kind+' dna').read,only(out,kind+' dna').reason],
    ['unread','The state is used, not the DNA.'])
  const alone=await read(character({dna}))
  assert.equal(only(alone,'body dna').reason,'DNA is not used.')
  assert.match(alone.cannotAssemble,/face state: not in the file; body state/)
})

test('a texture in a slot of another type is reported and not moved',async()=>{
  const out=await read(full({overrides:{face:{Basecolor:'T_N',Normal:'T_D'}}}))
  assert.equal(out.warnings.length,2)
  assert.match(out.warnings[0],/T_N is a normal map.*Basecolor/)
  assert.match(out.warnings[1],/T_D is not a normal map.*Normal/)
  assert.equal(out.slots.Basecolor.texture,'Hero/T_N.uasset')
  assert.match(entries(out,'Basecolor')[0].deviation,/normal map/)
})

test('switched off overrides are named and not applied',async()=>{
  const out=await read(full({enabled:false}))
  assert.equal(out.slots.Basecolor.source,'synthesized')
  assert.equal(out.slots.Body_Normal,undefined)
  const [override,made]=entries(out,'Basecolor')
  assert.equal(override.use,'not-applied')
  assert.match(override.reason,/switched off/)
  assert.equal(made.use,'applied')
  assert.deepEqual(out.warnings,[])
})

test('unknown slots, Epic assets and missing files are named',async()=>{
  const out=await read(full({overrides:{face:{Gloss:'T_D',Basecolor:'T_Missing',Normal:'/metahumancharacter/T_E.T_E'}}}))
  assert.match(only(out,'EFaceTextureType::Gloss').reason,/Unknown texture slot/)
  const [missing,made]=entries(out,'Basecolor')
  assert.equal(missing.read,'absent')
  assert.match(missing.reason,/not in the package/)
  assert.equal(made.use,'applied')
  assert.equal(out.slots.Basecolor.source,'synthesized')
  // An Epic override wins like any other. Its picture is not there to draw.
  assert.deepEqual(entries(out,'Normal').map(r=>[r.read,r.use]),[['needs-epic','not-applied'],['unread','not-applied']])
  assert.equal(entries(out,'Normal')[1].reason,unusable)
  assert.equal(out.slots.Normal.texture,undefined)
})

const unusable='The file names another texture for this slot, which could not be used.'

test('an override which cannot be decoded still wins, and the synthesized row says so',async()=>{
  const out=await read(full({textures:{T_D:{format:'TSF_G8'},T_N:textures.T_N}}))
  assert.deepEqual(entries(out,'Basecolor').map(r=>[r.use,r.source]),
    [['not-applied','override: Hero/T_D.uasset'],['not-applied','synthesized']])
  assert.equal(entries(out,'Basecolor')[1].reason,unusable)
  assert.equal(out.slots.Basecolor.source,'override')
  assert.equal(out.synthesized.Basecolor,undefined)
})

test('a body colour map which is named is used, and the synthesized one never',async()=>{
  const made={...synthesized,Body_Basecolor:png()}
  const used=await read(full({overrides:{body:{Body_Basecolor:'T_D'}},synthesized:made}))
  assert.equal(used.slots.Body_Basecolor.texture,'Hero/T_D.uasset')
  assert.deepEqual(entries(used,'Body_Basecolor').map(r=>[r.use,r.reason]),
    [['applied',undefined],['replaced','The file also holds a generated version of this map. The texture it names is used instead.']])
  const missing=await read(full({overrides:{body:{Body_Basecolor:'T_Missing'}},synthesized:made}))
  assert.equal(missing.slots.Body_Basecolor,undefined)
  assert.equal(missing.synthesized.Body_Basecolor,undefined)
  assert.deepEqual(entries(missing,'Body_Basecolor').map(r=>r.reason),['The file is not in the package.',noBodyColour])
  const broken=await read(full({overrides:{body:{Body_Basecolor:'T_D'}},synthesized:made}),
    {onTexture:()=>{throw Error('canvas full')}})
  assert.equal(entries(broken,'Body_Basecolor')[1].reason,noBodyColour)
  const without=await read(full({overrides:{body:{Body_Basecolor:'T_Missing'}}}))
  assert.equal(only(without,'Body_Basecolor').reason,'The file is not in the package.')
})

test('a texture that cannot be decoded is unread with a reason',async()=>{
  const out=await read(full({textures:{T_D:{format:'TSF_G8'},T_N:{width:2,height:2,stored:new Uint8Array(8)}}}))
  assert.match(entries(out,'Basecolor')[0].reason,/source format TSF_G8/)
  assert.match(only(out,'Body_Normal').reason,/data size/)
})

test('a synthesized picture which is not a PNG is unread and not offered',async()=>{
  const out=await read(character({states,records:r=>{r[4]={raw:new Uint8Array(40),method:0}}}))
  assert.match(only(out,'Basecolor').reason,/not a PNG/)
  assert.equal(out.slots.Basecolor,undefined)
})

test('an unsupported body version is refused by name and the rest is read',async()=>{
  const out=await read(character({states:{body:body5({version:8}),face:face()}}))
  assert.equal(out.states.body,null)
  assert.match(only(out,'body state').reason,/version 8 is not supported/)
  assert.equal(out.states.face.version,1)
})

test('a payload that does not match its record is unread',async()=>{
  const id=new Uint8Array(20).fill(7)
  const bytes=character({states,records:records=>{records[0]={raw:states.face,id};records[2]={raw:states.body,missing:true}}})
  const out=await read(bytes)
  assert.match(only(out,'face state').reason,/payload id mismatch/)
  assert.match(only(out,'body state').reason,/not stored/)
})

test('a payload stored outside the file is unread',async()=>{
  const out=await read(character({records:r=>{r[2]={raw:states.body,virtual:true}}}))
  assert.match(only(out,'body state').reason,/not stored/)
})

test('a declared size above the limit is refused before unpacking',async()=>{
  const data=container(states.body)
  new DataView(data.buffer).setBigUint64(16,2n**40n)
  let called=false
  const out=await read(character({records:records=>{records[2]={raw:states.body,data}}}),{decompress:()=>{called=true}})
  assert.match(only(out,'body state').reason,/out of range/)
  assert(!called)
})

test('selected items are named as not carried over, packaged hair and clothing too',async()=>{
  const item='/MetaHumanCharacter/Hair/WI_A.WI_A'
  const out=await read(character({selections:{Hair:item,Eyebrows:path('WI_B'),Outfits:path('WI_C')}}))
  for(const [part,source] of [['Hair',item],['Eyebrows',path('WI_B')],['Outfits',path('WI_C')]])
    assert.deepEqual([only(out,part).read,only(out,part).source,only(out,part).reason],['unread',source,notCarried])
  assert.equal(only(out,'Eyelashes').read,'absent')
  const packed=await read(character({info:manifest({},{bContainsGrooms:true,bContainsClothing:true})}))
  assert.equal(only(packed,'packaged hair').read,'unread')
  assert.equal(only(packed,'packaged clothing').read,'unread')
})

test('the items of clothing which are not Epic\'s are listed, the first sixteen only',async()=>{
  const shirts=Array.from({length:10},(_,i)=>path('WI_S'+i)),tops=Array.from({length:7},(_,i)=>path('WI_T'+i))
  const epicItem='/MetaHumanCharacter/Shirt.Shirt'
  const choices=[selection('Outfits',epicItem),...shirts.map(item=>selection('Outfits',item)),
    selection('Hair',path('WI_H')),...tops.map(item=>selection('Tops',item))]
  const out=await read(hero({instance:{SlotSelections:list(choices)}}))
  // Epic items and hair take none of the sixteen places.
  assert.deepEqual(out.garmentItems,[...shirts.map(item=>({slot:'Outfits',item})),
    ...tops.slice(0,6).map(item=>({slot:'Tops',item}))])
  const reasons=out.report.filter(r=>['Outfits','Tops','Hair'].includes(r.part)).map(r=>[r.source,r.reason])
  assert.deepEqual(reasons,[[path('WI_H'),notCarried],...[epicItem,...shirts,...tops.slice(0,6)].map(item=>[item,notCarried]),
    [tops[6],'Only 16 items of clothing are read.']])
  assert.deepEqual((await read(full())).garmentItems,[])
})

test('the selections of a 5.8 instance are read from their struct',async()=>{
  const worn=(slot,item)=>selection(slot,item,{structured:true,external:true})
  const instance={SlotSelections:list([worn('Hair',path('WI_B')),worn('Eyelashes','None.None')])}
  const out=await read(hero({instance,instanceClass:'MetaHumanInstance'}))
  assert.deepEqual([only(out,'Hair').read,only(out,'Hair').source],['unread',path('WI_B')])
  assert.equal(only(out,'Eyelashes').read,'absent')
})

test('selections of an unexpected form are named, and their slots are not called absent',async()=>{
  for(const instance of [{SlotSelections:int(1)},{SlotSelections:list([int(1)])},
    {SlotSelections:list([struct('SlotSelection',{Selection:struct('P',{SlotName:int(2)})})])},
    {SlotSelections:[['TextProperty'],0,()=>{}]}]){
    const out=await read(hero({instance}))
    assert(out.report.some(r=>/^(slot selection|SlotSelections)/i.test(r.part)&&r.read==='unread'))
    assert.equal(only(out,'Hair').read,'unread')
  }
  const empty=await read(hero({instance:{SlotSelections:list([struct('SlotSelection',{})])}}))
  assert.equal(only(empty,'Hair').read,'absent')
})

test('the settings row says when some properties were not read',async()=>{
  const odd=[['TextProperty'],0,()=>{}]
  const row=async options=>only(await read(character(options)),'settings')
  assert.equal((await row({props:{Label:odd}})).deviation,'some properties were not read')
  assert.equal((await row({skin:{Deep:struct('S',{Label:odd})}})).deviation,'some properties were not read')
  assert.equal((await row({})).deviation,undefined)
  // An instance is not a part of the settings.
  assert.equal((await row({instance:{Label:odd}})).deviation,undefined)
})

test('older character data without body textures and an object id are read',async()=>{
  const out=await read(character({states,version:0,guid:true}))
  assert.equal(out.states.body.version,5)
})

test('unknown character data is refused',async()=>{
  await assert.rejects(readMetaHuman(character({version:4})),/character data version 4/)
  await assert.rejects(readMetaHuman(archive({'Hero.uasset':new Uint8Array(32)})),/not an asset package/)
  const bytes=characterAsset({states})
  await assert.rejects(readMetaHuman(archive({'Hero.uasset':bytes.subarray(0,400)})),/damaged/)
  // A file cut inside the trailer keeps its tables, so the states are unread.
  const cut=await read(archive({'Hero.uasset':bytes.subarray(0,bytes.length-30)}))
  assert.match(only(cut,'body state').reason,/not stored/)
})

test('textures of one name in different folders do not replace each other',async()=>{
  const out=await read(hero({overrides:{face:{Basecolor:'/Game/Characters/Hero/Hero/A/T.T',Normal:'/Game/Characters/Hero/Hero/B/T.T'}}},
    {'Hero/A/T.uasset':tile(10),'Hero/B/T.uasset':tile(200)}))
  assert.deepEqual([out.slots.Basecolor.texture,out.slots.Normal.texture],['Hero/A/T.uasset','Hero/B/T.uasset'])
  assert.deepEqual(Object.values(out.textures).map(t=>[t.name,t.data[0]]),[['T',10],['T',200]])
})

test('one payload named by many records is unpacked and counted once',async()=>{
  const picture=png(),every={Basecolor:picture,Normal:picture,Body_Normal:picture}
  const out=await read(hero({synthesized:every}),{budget:picture.length})
  const all=Object.values(out.synthesized)
  assert.equal(all.length,3)
  assert(all.every(x=>x.png===all[0].png))
  const use=counting()
  await read(hero({states:{face:face(),body:body5()},records:r=>{r[2]=r[0]}}),{decompress:use})
  assert.equal(use.calls,1)
})

test('nothing above the budget is unpacked or kept',async()=>{
  const use=counting()
  const out=await read(full(),{decompress:use,budget:10})
  assert.equal(use.calls,0)
  for(const part of ['face state','body state','Normal'])assert.match(entries(out,part)[0].reason,/would pass 0 MiB/)
  assert.match(entries(out,'Basecolor')[0].reason,/would pass/)
  assert.deepEqual(Object.keys(out.textures),[])
  const one=hero({overrides:{face:{Basecolor:'A',Normal:'B'}}},{'Hero/A.uasset':tile(1),'Hero/B.uasset':tile(2)})
  const kept=await read(one,{budget:4})
  assert.deepEqual(Object.keys(kept.textures),['Hero/A.uasset'])
  assert.match(only(kept,'Normal').reason,/would pass/)
  // Pixels handed over are not kept, so they are not counted.
  const handed=await read(one,{budget:4,onTexture:()=>{}})
  assert.equal(Object.keys(handed.textures).length,2)
})

test('large pictures, states and textures of a wrong size are refused before unpacking',async()=>{
  const use=counting()
  const big={raw:png(),method:0,size:64*2**20+1},long={raw:states.body,size:6e6+1}
  const out=await read(character({records:r=>{r[2]=long;r[4]=big}}),{decompress:use})
  assert.match(only(out,'body state').reason,/state above 6 MB/)
  assert.match(only(out,'Basecolor').reason,/above 64 MiB/)
  assert.equal(use.calls,0)
  const wrong=await read(hero({overrides:{face:{Basecolor:'T'}}},{'Hero/T.uasset':textureAsset({stored:new Uint8Array(8)})}),
    {decompress:()=>assert.fail('unpacked')})
  assert.match(only(wrong,'Basecolor').reason,/data size/)
})

const newSet=(change={})=>({TextureMaterialOverrides:struct('Overrides',change)})
const files={'Hero/T.uasset':tile(1),'Hero/U.uasset':tile(2)}
const chosen=async(skin,more={})=>{
  const out=await read(hero({skin,synthesized,...more},files))
  return [out,[out.slots.Basecolor,out.slots.Normal].map(s=>s.texture?.slice(5,-7)??s.source)]
}

test('the overrides of engine 5.8 are read, and an old set replaces them',async()=>{
  const added=newSet({bEnableTextureOverrides:bool(true),TextureOverrides:textureSet({face:{Basecolor:'T'}})})
  assert.deepEqual((await chosen(added,{version:3}))[1],['T','synthesized'])
  // The old switch turns the new set on.
  const off=newSet({TextureOverrides:textureSet({face:{Basecolor:'T'}})})
  assert.deepEqual((await chosen(off))[1],['synthesized','synthesized'])
  assert.deepEqual((await chosen({...off,bEnableTextureOverrides:bool(true)}))[1],['T','synthesized'])
  // Any old entry, even an empty one, replaces the whole new set.
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet({face:{Normal:'U'}})}))[1],['synthesized','U'])
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet({body:{Body_Normal:'/x/None'}})}))[1],['synthesized','synthesized'])
  assert.deepEqual((await chosen({...added,TextureOverrides:textureSet()}))[1],['T','synthesized'])
})

test('material overrides and data after the textures are named',async()=>{
  const materials=enabled=>newSet({bEnableMaterialOverrides:bool(enabled),MaterialOverrides:struct('M',{Skin:soft(path('M_Skin'))})})
  assert.match(only((await chosen(materials(true)))[0],'material overrides').reason,/not read/)
  assert.match(only((await chosen(materials(false)))[0],'material overrides').reason,/switched off/)
  assert.equal(entries((await chosen(newSet()))[0],'material overrides').length,0)
  for(const [version,tail,rows] of [[2,[0,0,0,0],0],[2,[1,0,0,0],1],[3,[0,0,0,0,0,0,0,0],0],[3,[0,0,0,0,1,0,0,0],1],[3,[0,0,0,0,0,0,0,0,5],1]]){
    const out=await read(hero({version,tail:new Uint8Array(tail)}))
    assert.equal(entries(out,'data after the textures').length,rows,version+': '+tail)
  }
  await assert.rejects(read(hero({version:1,tail:new Uint8Array(4)})),/unexpected data after the textures/)
})

test('overrides that could not be read keep the synthesized textures of that group out',async()=>{
  const picture={Basecolor:png(),Body_Normal:png()}
  const text=[['TextProperty'],0,w=>w.u32(9)]
  const numbers=map(['EnumProperty',['EFaceTextureType']],['IntProperty'],[['EFaceTextureType::Basecolor',int(4)]])
  const cases={
    'SkinSettings.TextureOverrides.Face':{skin:{TextureOverrides:struct('S',{Face:text})}},
    'EFaceTextureType::Basecolor':{skin:{TextureOverrides:struct('S',{Face:numbers})}},
    'SkinSettings.bEnableTextureOverrides':{skin:{bEnableTextureOverrides:text}},
    'SkinSettings.TextureMaterialOverrides.TextureOverrides':{skin:newSet({TextureOverrides:text})}
  }
  // A switch of another type is decoded, but cannot be trusted.
  for(const [part,options] of [...Object.entries(cases),[undefined,{skin:{bEnableTextureOverrides:int(1)}}]]){
    const out=await read(hero({synthesized:picture,...options}))
    if(part)assert.equal(only(out,part).read,'unread',part)
    assert.equal(out.slots.Basecolor,undefined,part)
    assert.equal(only(out,'Basecolor').use,'not-applied')
    assert.match(only(out,'Basecolor').reason,/overrides were not read/)
    assert.equal(only(out,'Cavity').read,'unread')
    assert.equal(only(out,'Normal').read,'unread')
    // A failure in the face set leaves the body alone.
    const body=/Face|EFace/.test(part??'')
    assert.equal(out.slots.Body_Normal?.source,body?'synthesized':undefined,part)
  }
})

test('a property that cannot be read is named and the rest is kept',async()=>{
  const out=await read(hero({states,props:{Label:[['TextProperty'],0,w=>w.u32(9)],Odd:[['ArrayProperty'],0,w=>w.i32(1)],
    Deep:struct('A',{Wide:[['UInt64Property'],0,w=>w.i64(5)],Kept:int(1)}),Flags:list(Array(70000).fill(int(1)))}}))
  assert.deepEqual(['Label','Odd','Deep.Wide','Flags'].map(part=>only(out,part).read),Array(4).fill('unread'))
  assert.match(only(out,'Odd').reason,/property type/)
  assert.match(only(out,'Flags').reason,/more than 65536/)
  assert.deepEqual(out.settings.Deep,{Kept:1})
  assert.equal(out.states.body.version,5)
  const many=await read(hero({props:Object.fromEntries(Array.from({length:300},(_,i)=>['P'+i,[['TextProperty'],0,()=>{}]]))}))
  assert.equal(entries(many,'P0').length,1)
  assert.match(only(many,'properties').reason,/44 more/)
  assert.equal(only(many,'Basecolor').read,'unread')
})

test('every item of a slot and every file that was not read is listed',async()=>{
  const items=['/MetaHumanCharacter/Shirt.Shirt',path('Boots'),path('Boots')].map(item=>selection('Outfits',item))
  const out=await read(hero({instance:{SlotSelections:list(items)}},{'Hero/T_Lost.uasset':tile(1),'FileList.json':strToU8('{}'),'Thumb.png':png()}))
  assert.equal(entries(out,'Outfits').length,2)
  assert.deepEqual(out.report.filter(r=>r.source==='package').map(r=>r.part),['Hero/T_Lost.uasset','Thumb.png'])
})

test('two instances are both listed',async()=>{
  const out=await read(archive({'Hero.uasset':asset({custom:[[characterGuid,1]],exports:[
    {cls:'MetaHumanCharacter',name:'Hero',records:Array(4+faceSlots.length+bodySlots.length).fill(null)},
    ...['A','B'].map(name=>({cls:'MetaHumanCharacterInstance',name,
      props:{SlotSelections:list([selection('Hair',path(name))])}}))]})}))
  assert.deepEqual(entries(out,'Hair').map(r=>r.source),[path('A'),path('B')])
})

test('a file of the package is found by its path from the character folder',async()=>{
  const one=async(target,info,name='Hero/Tex/T.uasset')=>{
    const out=await read(hero({overrides:{face:{Basecolor:target}}},{[name]:tile(1)},info))
    assert(!JSON.stringify([out.report,out.warnings,Object.keys(out)]).includes('Hero.Hero'))
    return [entries(out,'Basecolor')[0],out]
  }
  const [found]=await one('/game/characters/HERO/Hero/tex/t.t')
  assert.equal(found.read,'read')
  assert.equal(found.source,'override: Hero/Tex/T.uasset')
  for(const outside of ['/OtherPlugin/Nope/Hero/Tex/T.T','/Game/Other/Hero/Tex/T.T','/Game/Characters/Hero/Tex/T.T']){
    const [row]=await one(outside)
    assert.equal(row.read,'absent',outside)
    assert.match(row.reason,/not in the package/)
  }
  for(const assetData of [undefined,{objectPath:'/Game/Characters/Hero/Other.Other'},{objectPath:7}]){
    const [row,out]=await one(path('Tex/T'),manifest({assetData}))
    assert.equal(row.read,'unread')
    assert.match(row.reason,/location of the file is not determined/)
    assert(out.report.some(r=>r.part==='Hero/Tex/T.uasset'))
  }
})

test('a texture that is not accepted is read but not applied',async()=>{
  const out=await read(full(),{onTexture:()=>{throw Error('canvas full')}})
  const [row]=entries(out,'Basecolor')
  assert.deepEqual([row.read,row.use],['read','not-applied'])
  assert.match(row.reason,/not accepted: canvas full/)
  assert.equal(out.textures['Hero/T_D.uasset'].data,undefined)
})

test('picture settings, unread properties and a second payload of a texture are named',async()=>{
  const one=texture=>read(hero({overrides:{face:{Basecolor:'T'}}},{'Hero/T.uasset':textureAsset({width:1,height:1,stored:red(1),...texture})}))
  const settings={bFlipGreenChannel:bool(true),bChromaKeyTexture:bool(true),AdjustBrightness:float(2),AdjustSaturation:float(.5),
    AdjustHue:float(1),CompositeTexture:[['ObjectProperty'],0,w=>w.i32(-1)]}
  const changed=only(await one({props:settings}),'Basecolor').deviation
  for(const name of Object.keys(settings))assert(changed.includes(name),name)
  const same=await one({props:{AdjustBrightness:float(1),AdjustVibrance:float(0),CompositeTexture:[['ObjectProperty'],0,w=>w.i32(0)],
    Id:[['StructProperty',['Guid']],8,w=>w.raw(new Uint8Array(16))]}})
  assert.equal(only(same,'Basecolor').deviation,undefined)
  const text=[['TextProperty'],0,w=>w.u32(1)]
  assert.match(only(await one({props:{Note:text}}),'Basecolor').deviation,/unread properties: Note/)
  for(const key of ['CompressionFormat','Blocks','NumMips'])
    assert.match(only(await one({source:{[key]:text}}),'Basecolor').reason,/source description was not read/,key)
  assert.match(only(await one({source:{Blocks:int(2)}}),'Basecolor').reason,/layers, mips or tiles/)
  assert.match(only(await one({spare:[red(2)]}),'Basecolor').reason,/expected one payload/)
})

test('older trailers and engines 5.4 and 5.5 are read',async()=>{
  for(const options of [{trailerVersion:0},{trailerVersion:1},{ue5:1012},{ue5:1015}]){
    const out=await read(character({states,...options}))
    // Not deepEqual: a failing comparison of states this large exhausts memory.
    assert(out.states.body&&Buffer.from(out.states.body.bytes).equals(states.body),JSON.stringify(options))
  }
})

test('clothing follows only one default instance, never the union of outfits',async()=>{
  const outfits=names=>read(archive({'Hero.uasset':asset({custom:[[characterGuid,1]],exports:[
    {cls:'MetaHumanCharacter',name:'Hero',records:Array(4+faceSlots.length+bodySlots.length).fill(null)},
    ...names.map((name,i)=>({cls:'MetaHumanCharacterInstance',name,
      props:{SlotSelections:list([selection('Outfits',path('Shirt'+i))])}}))]})}))
  const choice=await outfits(['Preview','DefaultInstance','Spare'])
  assert.deepEqual(choice.garmentItems,[{slot:'Outfits',item:path('Shirt1')}])
  assert.equal(entries(choice,'Outfits').filter(r=>/another instance/.test(r.reason)).length,2)
  const ambiguous=await outfits(['A','B'])
  assert.deepEqual(ambiguous.garmentItems,[])
  assert.match(entries(ambiguous,'Outfits')[0].reason,/no unique default/)
  assert.deepEqual((await outfits(['A'])).garmentItems,[{slot:'Outfits',item:path('Shirt0')}])
})
