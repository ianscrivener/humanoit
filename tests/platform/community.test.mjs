import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir,readFile,stat} from 'node:fs/promises'
import {communityFile,communityId,communityKinds,communityState,parseCommunity,readCommunity} from '../../src/content/community.js'
import {maxAccessoryBytes,parseAccessories} from '../../src/content/accessories.js'
import {contentItems} from '../../services/content-catalog.mjs'
import {accessoryLibrary} from '../../src/content/accessory-library.js'
import {starter} from '../../src/content/starter.js'

const root=new URL('../../community/',import.meta.url)
const feet=starter.feet.find(item=>item.identity)

test('every community preset in the repository is valid',async()=>{
  const folders=(await readdir(root)).filter(name=>name!=='README.md').sort()
  assert.deepEqual(folders,['accessories','characters','feet','hands'])
  for(const folder of folders)for(const name of await readdir(new URL(folder+'/',root))){
    if(name==='.gitkeep')continue
    const path='community/'+folder+'/'+name,file=new URL(folder+'/'+name,root)
    assert.match(name,/^[a-z0-9][a-z0-9-]{0,63}\.json$/,path+': use lowercase letters, digits and hyphens')
    const info=await stat(file)
    assert(info.isFile(),path+' is not a file')
    // Leave room for the indentation that the exported file uses.
    assert(info.size<=(communityKinds[folder]?.limit*4||maxAccessoryBytes),path+' is too large')
    const id=name.slice(0,-5),source=await readFile(file,'utf8')
    try{
      if(folder==='accessories'){
        const pack=parseAccessories(source)
        assert.equal(pack.id,id,'Name the file after its package ID.')
        assert(!contentItems.some(item=>item.id===id),'This ID belongs to the editor catalog.')
      }else parseCommunity(folder,source,id)
    }catch(error){assert.fail(path+': '+error.message)}
  }
})

test('hands and feet export to a named file that reads back unchanged',()=>{
  for(const [kind,item] of [['hands',starter.hands[0]],['feet',feet]]){
    const file=communityFile(kind,{name:' Long Élan 2 ',author:'Ana',description:'',data:item.identity})
    assert.equal(file.path,'community/'+kind+'/long-elan-2.json')
    const read=parseCommunity(kind,file.text,'long-elan-2')
    assert.equal(read.name,'Long Élan 2')
    assert.equal(read.author,'Ana')
    assert.deepEqual(read.identity,JSON.parse(file.text).identity)
  }
  assert.equal(communityId('手'),'')
  assert.throws(()=>communityFile('hands',{name:'手',author:'Ana',data:starter.hands[0].identity}),/Latin alphabet/)
  assert.throws(()=>communityFile('hands',{name:'Long',author:' ',data:starter.hands[0].identity}),/Author/)
})

test('a preset cannot change its ID, type or fields',()=>{
  const file=JSON.parse(communityFile('hands',{name:'Long',author:'Ana',data:starter.hands[0].identity}).text)
  assert.throws(()=>readCommunity('hands',file,'short'),/match its ID/)
  assert.throws(()=>readCommunity('feet',file),/Export the file again/)
  assert.throws(()=>readCommunity('toString',file),/Unknown preset type/)
  assert.throws(()=>readCommunity('hands',{...file,url:'x'}),/Unknown field url/)
  assert.throws(()=>readCommunity('hands',{...file,name:'<b>x</b>'}),/Name/)
  assert.throws(()=>readCommunity('hands',{...file,thumb:'data:image/jpeg;base64,/9j/AAAA'}),/thumbnail/)
  assert.throws(()=>readCommunity('hands',{...file,identity:{...file.identity,script:1}}),/Invalid hand identity/)
  assert.throws(()=>parseCommunity('hands','{'),/valid JSON/)
})

const character=()=>({version:3,engine:'epic',preset:'asian',name:'Draft',targets:{},prior:null,detail:{length:4},layers:[],
  attachments:{},head:{preset:'neutral',values:{}},blend:{amount:0},look:{skin:'#e7bbaa',hair:'bun'},wardrobe:{items:[{name:'Top',type:'sandTop'}]}})

test('a character export drops workspace details and keeps the recipe',()=>{
  const state={...character(),viewpoint:{},hairHistoryId:'x',faceLibrary:[1],references:{}}
  const copy=structuredClone(state)
  const file=communityFile('characters',{name:'Mei',author:'Ana',data:state,thumb:'data:image/jpeg;base64,/9j/AAAA'})
  assert.deepEqual(state,copy,'The open project must not change')
  const read=parseCommunity('characters',file.text,'mei')
  assert.deepEqual(read.state,{...character(),name:'Mei'})
  assert.equal(communityState(state,'Mei').viewpoint,undefined)
})

test('a character cannot carry imported files or a publisher preset',()=>{
  const reject=(change,message)=>{
    const state=character()
    change(state)
    assert.throws(()=>communityFile('characters',{name:'Mei',author:'Ana',data:state}),message)
  }
  reject(s=>s.preset='ue:Cameron',/Petite, Anime, Evan or Neutral/)
  reject(s=>s.engine='momentum',/MetaHuman project/)
  reject(s=>s.attachments.groom={id:'a'.repeat(64)},/groom/)
  reject(s=>s.prior=[1],/imported file/)
  reject(s=>s.blend={amount:20,key:'ue:Cameron'},/blend/)
  reject(s=>s.layers=[{sources:[{key:'body:athletic',weight:1}]}],/blend/)
  reject(s=>s.head.preset='dna:abc',/face/)
  reject(s=>s.look.faceMap='AAAA',/photo detail/)
  reject(s=>s.head.partOffsets={},/scan detail/)
  reject(s=>s.wardrobe.items[0].image='data:image/png;base64,AA==',/garment “Top”/)
  reject(s=>s.look.source='https://example.com/a.png',/state\.look\.source/)
  reject(s=>s.detail.big=Array(200000).fill(1),/320 KB/)
})

test('a character cannot carry a garment with its own skin or the shape of a wearer',()=>{
  for(const [geometry,message] of [[{skin:{}},/own skin weights/],[{skin:{},wearer:{}},/shape of its wearer/]]){
    const state=character()
    state.wardrobe.items.push({name:'Shirt',type:'projectGarment',geometry})
    assert.throws(()=>communityFile('characters',{name:'Mei',author:'Ana',data:state}),message)
    assert.throws(()=>communityFile('characters',{name:'Mei',author:'Ana',data:state}),/garment “Shirt”/)
  }
})

test('community accessories join the library until a local copy replaces them',()=>{
  const rows=new Map()
  const storage={get length(){return rows.size},key:i=>[...rows.keys()][i],getItem:key=>rows.get(key)??null,
    setItem:(key,value)=>rows.set(key,value),removeItem:key=>rows.delete(key)}
  const design={id:'band',name:'Band',digit:'ring',side:'right',bands:[{y:0,width:24}],
    fit:{height:40,scale:100,clearance:.2,thickness:1.8,roundness:90},finish:{color:'#edece9',roughness:.2,metalness:.96}}
  const pack=version=>({format:'humanoit-accessories-1',id:'thin-bands',version,title:'Thin bands',designs:[design]})
  const library=accessoryLibrary(storage,[pack(1)])
  assert.equal(library.active().filter(row=>row.id==='thin-bands').length,1)
  library.install(pack(2))
  assert.deepEqual(library.active().filter(row=>row.id==='thin-bands').map(row=>row.version),[2])
})
