import test from 'node:test'
import assert from 'node:assert/strict'
import {readPackage,readProperties,readRecords,readPayload,readWired,objectPath,maxBlobBytes,maxPath,maxName,
  maxSoftPath,maxTypeNodes,maxRefs,maxItems} from '../../src/metahuman/uasset.js'
import {asset,int,bool,float,enumValue,struct,soft,list,map,nameValue,rawHash,container,object,wire,guid}
  from './fixture.mjs'

const raw=new Uint8Array([1,2,3,4,5])
const props={Count:int(7),On:bool(true),Scale:float(.5),Kind:enumValue('EKind','EKind::Two'),
  Inner:struct('Thing',{Who:nameValue('me'),Items:list([int(1),int(2)])}),
  Slots:map(['EnumProperty',['ESlot']],['SoftObjectProperty'],[['ESlot::A',soft('/Game/A.A')]]),
  Odd:[['TextProperty'],0,w=>w.u32(99)],After:int(3)}
const build=options=>asset({exports:[{cls:'Thing',name:'One',props,records:[{raw},null]}],...options})
const open=bytes=>{const pkg=readPackage(bytes);return [pkg,pkg.exports[0]]}
const one=(props,options)=>{
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',props}],...options}))
  return readProperties(pkg,item)
}

test('tables, properties, records and the trailer are read',()=>{
  const [pkg,item]=open(build({custom:[[[1,2,3,4],2]]}))
  assert.equal(item.cls,'Thing')
  assert.equal(item.name,'One')
  assert.equal(pkg.custom.get('1,2,3,4'),2)
  assert.deepEqual(readProperties(pkg,item).values,{Count:7,On:true,Scale:.5,Kind:'EKind::Two',
    Inner:{Who:'me',Items:[1,2]},Slots:{'ESlot::A':'/Game/A.A'},After:3})
  const {records,left}=readRecords(pkg,item,2)
  assert.equal(left,0)
  assert.equal(records[1].size,0)
  assert.equal(records[0].size,5)
  assert.deepEqual(readPayload(pkg,records[0]),container(raw))
  assert.equal(records[0].id,Buffer.from(rawHash(raw).subarray(0,20)).toString('hex'))
})

test('a map with a struct as its key is unread and the rest is kept',()=>{
  const {values,unread}=one({Bags:[['MapProperty',[['StructProperty',['Key']],['IntProperty']]],0,(w,p)=>{
    w.i32(0).i32(1)
    p.props(w,{Who:nameValue('me')})
    w.i32(1)
  }],After:int(1)})
  assert.deepEqual(values,{After:1})
  assert.deepEqual(unread.map(u=>u.path),['Bags'])
})

test('an object id before the records is skipped',()=>{
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',guid:true,records:[{raw}]}]}))
  assert.equal(readRecords(pkg,item,1).records[0].size,5)
})

test('name numbers, property flags, script start and serialization control are read',()=>{
  const flagged=(value,bits,more)=>[value[0],bits,value[2],more]
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',junk:7,control:2,records:[{raw}],props:{
    Who:nameValue(['me',3]),Indexed:flagged(int(1),1,{index:2}),Tagged:flagged(int(2),2),
    Extended:flagged(int(3),4,{extension:2}),Plain:flagged(int(4),4,{extension:1}),Last:int(5)}}]}))
  assert.deepEqual(readProperties(pkg,item).values,{Who:'me_2','Indexed[2]':1,Tagged:2,Extended:3,Plain:4,Last:5})
  assert.equal(readRecords(pkg,item,1).records[0].size,5)
})

test('an object property names an import',()=>{
  const reference=k=>[['ObjectProperty'],0,w=>w.i32(k)]
  assert.deepEqual(one({Kind:reference(-1),Empty:reference(0),Own:reference(1)}).values,{Kind:'Thing',Empty:null,Own:'One'})
})

test('a property type with too many parts is refused and a nested one is read',()=>{
  // Every level is within its own limits. Only the sum is not.
  const wide=(depth,children)=>['IntProperty',depth?Array(children).fill(wide(depth-1,children)):[]]
  assert.throws(()=>one({Bomb:[wide(3,7),0,()=>{}]}),/property type with more than 32 parts/)
  const leaves=n=>['TextProperty',Array(7).fill(['A',[]]).map((leaf,i)=>i<n?['A',Array(6).fill(leaf)]:leaf)]
  const nodes=type=>1+type[1].reduce((sum,inner)=>sum+nodes(inner),0)
  const at=leaves(4)
  assert.equal(nodes(at),maxTypeNodes)
  assert.deepEqual(one({Full:[at,0,()=>{}],After:int(1)}).values,{After:1})
  at[1][6][1]=[['A',[]]]
  assert.throws(()=>one({Over:[at,0,()=>{}]}),/more than 32 parts/)
  const inside=(name,type)=>[name,[[type,[['/Script/Test',[]]]]]]
  const [kind,inner]=['MapProperty',[inside('EnumProperty','ESlot'),inside('StructProperty','S')]]
  const {values}=one({Slots:[[kind,inner],0,(w,p)=>{
    w.i32(0).i32(1)
    p.name(w,'ESlot::A')
    p.props(w,{Count:int(2)})
  }]})
  assert.deepEqual(values,{Slots:{'ESlot::A':{Count:2}}})
})

test('a name or a soft path above its limit is refused',()=>{
  const long='n'.repeat(maxName)
  assert.deepEqual(one({Who:nameValue(long)}).values,{Who:long})
  assert.throws(()=>one({Who:nameValue(long+'n')}),/string length/)
  // Package, object, sub path and the two marks between them.
  const path=extra=>'/Game/A.B:'+'s'.repeat(maxSoftPath-'/Game/A.B:'.length+extra)
  assert.equal(path(0).length,maxSoftPath)
  assert.deepEqual(one({Target:soft(path(0))}).values,{Target:path(0)})
  assert.throws(()=>one({Target:soft(path(1))}),/soft path length/)
})

test('the values of one asset are limited and reading an export again costs nothing',()=>{
  const full=list(Array(65536).fill(int(0)))
  const many=Object.fromEntries(Array.from({length:9},(_,i)=>['L'+i,full]))
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',props:{...many,After:int(1)},records:[{raw}]}]}))
  const out=readProperties(pkg,item)
  assert.equal(Object.keys(out.values).length,8,'seven lists and the value after them')
  assert.deepEqual(out.unread.map(u=>u.path),['L7','L8'])
  assert.match(out.unread[0].reason,/too many values/)
  assert.equal(out.values.After,1)
  const spent=pkg.spent
  assert.equal(readRecords(pkg,item,1).records[0].size,5)
  assert.equal(pkg.spent,spent)
})

test('unread properties are named up to a limit for the whole asset',()=>{
  const unknown=Object.fromEntries(Array.from({length:200},(_,i)=>['P'+i,[['TextProperty'],0,()=>{}]]))
  const pkg=readPackage(asset({exports:['One','Two'].map(name=>({cls:'Thing',name,props:unknown}))}))
  const [first,second]=pkg.exports.map(item=>readProperties(pkg,item))
  assert.deepEqual([first.unread.length,first.more,second.unread.length,second.more],[200,0,56,144])
})

test('natively stored vectors and object ids are decoded',()=>{
  const native=(struct,write)=>[['StructProperty',[struct]],8,write]
  const out=one({Four:native('Vector4',w=>{for(const n of [1,2,3,4])w.num('setFloat64',8,n)}),
    Id:native('Guid',w=>w.raw(new Uint8Array(16).fill(10)))})
  assert.deepEqual(out.values,{Four:{X:1,Y:2,Z:3,W:4},Id:'0a'.repeat(16)})
  assert.deepEqual(out.unread,[])
})

test('only the reference of a wardrobe item is read from a native struct',()=>{
  const native=name=>{
    const [type,,write]=struct(name,{Asset:soft('/Game/A.A')})
    return [type,8,write]
  }
  const out=one({Known:native('EditorOnlyAssetReference'),Other:native('SomethingElse')})
  assert.deepEqual(out.values,{Known:{Asset:'/Game/A.A'}})
  assert.deepEqual(out.unread.map(u=>u.path),['Other'])
})

const byteArray=n=>[['ArrayProperty',[['ByteProperty']]],0,w=>w.i32(n).raw(new Uint8Array(n).fill(3))]

test('byte arrays are copies that do not keep the file',()=>{
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',props:{Blob:byteArray(100000)}}]}))
  // A Buffer too: its slice would still be a view.
  for(const [from,first] of [[pkg,item],open(Buffer.from(pkg.a))]){
    const {Blob}=readProperties(from,first).values
    assert.equal(Blob.length,100000)
    assert.notEqual(Blob.buffer,from.a.buffer)
    assert.equal(Blob.buffer.byteLength,100000)
    assert(Blob.every(x=>x===3))
  }
})

test('the byte arrays of one asset are limited together, apart from other values',()=>{
  const half=maxBlobBytes/2
  const pkg=readPackage(asset({exports:[
    {cls:'Thing',name:'One',props:{A:byteArray(half),B:byteArray(half+1),C:byteArray(half)}},
    {cls:'Thing',name:'Two',props:{D:byteArray(1),Empty:byteArray(0),E:int(1)}}]}))
  const [first,second]=pkg.exports.map(item=>readProperties(pkg,item))
  assert.equal(maxBlobBytes,4*2**20)
  assert.deepEqual(Object.keys(first.values),['A','C'])
  assert.deepEqual(first.unread.map(u=>u.path),['B'])
  assert.match(first.unread[0].reason,/byte arrays above 4 MiB/)
  assert.deepEqual(Object.keys(second.values),['Empty','E'])
  assert.match(second.unread[0].reason,/byte arrays above 4 MiB/)
  assert.equal(pkg.spent,6,'one for each property, none for the bytes')
})

test('a long property path is cut and ordinary ones are whole',()=>{
  const odd=[['TextProperty'],0,()=>{}]
  const paths=props=>one(props).unread.map(u=>u.path)
  const fill=n=>'n'.repeat(n),long=fill(maxName)
  assert.deepEqual(paths({[fill(maxPath)]:odd}),[fill(maxPath)])
  assert.deepEqual(paths({[fill(maxPath+1)]:odd}),[fill(maxPath-1)+'…'])
  // The limit holds for the whole path, however many parts make it.
  assert.deepEqual(paths({[fill(maxPath-2)]:struct('S',{a:odd,bc:odd})}),[fill(maxPath-2)+'.a',fill(maxPath-2)+'.…'])
  const nested=paths({[long]:struct('S',{[long]:struct('S',{Leaf:odd})}),
    Map:map(['NameProperty'],['StructProperty',['S']],[[long,struct('S',{Leaf:odd})]]),
    List:list([struct('S',{[long]:odd})])})
  assert.deepEqual(nested.map(p=>[p.length,p.at(-1)]),Array(3).fill([maxPath,'…']))
  assert.deepEqual(paths({SkinSettings:struct('S',{TextureOverrides:struct('S',{Face:odd})})}),['SkinSettings.TextureOverrides.Face'])
})

test('a value that leaves bytes of its stored size is not read',()=>{
  const longer=([type,bits,write])=>[type,bits,(w,p)=>{write(w,p);w.u8(0)}]
  const {values,unread}=one({Number:longer(int(7)),Flag:longer(bool(true)),Blob:longer(byteArray(2)),
    List:longer(list([int(1)])),Inner:struct('S',{Bad:longer(int(1)),Good:int(2)}),After:int(3)})
  assert.deepEqual(values,{Inner:{Good:2},After:3})
  assert.deepEqual(unread.map(u=>u.path),['Number','Flag','Blob','List','Inner.Bad'])
  for(const {reason} of unread)assert.match(reason,/1 bytes are left/)
})

test('a missing or inconsistent payload is refused',()=>{
  const [pkg,item]=open(asset({exports:[{cls:'Thing',name:'One',records:[{raw,missing:true}]}]}))
  assert.throws(()=>readPayload(pkg,readRecords(pkg,item,1).records[0]),/not stored/)
  const [whole,first]=open(build())
  const record=readRecords(whole,first,2).records[0]
  assert.throws(()=>readPayload(whole,{...record,size:6}),/size mismatch/)
  assert.throws(()=>readPayload(whole,{...record,flags:0x201}),/not stored/)
  assert.throws(()=>readRecords(whole,first,3),/truncated/)
})

const patch=(bytes,at,value)=>{const a=bytes.slice();new DataView(a.buffer).setInt32(at,value,true);return a}
const find=(bytes,value)=>{
  const v=new DataView(bytes.buffer,bytes.byteOffset)
  for(let i=0;i+4<=bytes.length;i++)if(v.getInt32(i,true)===value)return i
  assert.fail('value not found')
}

test('damaged files are refused before anything is allocated',()=>{
  const bytes=build()
  assert.throws(()=>readPackage(new Uint8Array(64)),/not an asset package/)
  assert.throws(()=>readPackage(bytes.subarray(0,40)),/truncated|range/)
  assert.throws(()=>readPackage(bytes.subarray(0,bytes.length-200)),/range|truncated/)
  assert.throws(()=>readPackage(build({ue5:1009})),/older than 5\.4/)
  assert.throws(()=>readPackage(build({flags:0x80000000})),/cooked/)
  // Custom version count and name count.
  assert.throws(()=>readPackage(patch(bytes,48,1e9)),/count/)
  const [pkg,item]=open(bytes)
  // The first property name of the export, then its declared size.
  const [bad,first]=open(patch(bytes,item.offset+1,1e9))
  assert.throws(()=>readProperties(bad,first),/name index/)
  const [long,other]=open(patch(bytes,item.offset+1+8+12,1e9))
  assert.throws(()=>readProperties(long,other),/truncated/)
  assert.throws(()=>readPackage(patch(bytes,find(bytes,item.offset),1e9)),/export range/)
  const footer=bytes.length-12
  assert.throws(()=>readPackage(patch(bytes,footer,1e9)),/offset|truncated/)
  // The stored size in the first table entry, after its id and offset.
  const start=bytes.length-new DataView(bytes.buffer).getUint32(bytes.length-12,true)
  assert.throws(()=>readPackage(patch(bytes,start+28+28,1e9)),/payload offset/)
})

const floats=(...x)=>w=>{for(const n of x)w.f32(n)}
const connected=props=>{
  const pkg=readPackage(asset({exports:[{cls:'Thing',name:'One',props},{cls:'Thing',name:'Two'}]}))
  return [pkg,pkg.exports[0]]
}

test('connections of five types are read with their output, mask and constant',()=>{
  const [pkg,item]=connected({
    A:wire(2,{output:3,mask:[0,2]}),
    B:wire(1,{type:'ScalarMaterialInput',value:floats(.5),used:true}),
    C:wire(0,{type:'Vector2MaterialInput',value:floats(1,2),used:true}),
    D:wire(0,{type:'VectorMaterialInput',value:floats(1,2,3),used:true}),
    E:wire(0,{type:'ColorMaterialInput',value:floats(.25,.5,.75,1),used:true}),
    // An FColor is blue first and sRGB.
    F:wire(0,{type:'ColorMaterialInput',value:w=>w.raw(new Uint8Array([0,188,255,255])),used:true}),
    G:wire(2,{type:'ScalarMaterialInput',value:floats(9)}),
    Id:guid('000102030405060708090a0b0c0d0e0f')})
  const {values,unread}=readWired(pkg,item)
  assert.deepEqual(unread,[])
  assert.deepEqual(values.A,{node:2,output:3,mask:[0,2]})
  assert.deepEqual(values.B,{node:1,output:0,constant:[.5]})
  assert.deepEqual(values.C.constant,[1,2])
  assert.deepEqual(values.D.constant,[1,2,3])
  assert.deepEqual(values.E.constant,[.25,.5,.75])
  assert.deepEqual(values.F.constant.map(x=>Math.round(x*1000)/1000),[1,.503,0])
  assert.deepEqual(values.G,{node:2,output:0})
  assert.equal(values.Id,'000102030405060708090a0b0c0d0e0f')
})

test('a connection to an export or import which is not there is not read',()=>{
  for(const node of [3,-99]){
    const [pkg,item]=connected({A:wire(node),After:int(1)})
    const {values,unread}=readWired(pkg,item)
    assert.equal(values.A,undefined)
    assert.equal(values.After,1)
    assert.match(unread[0].reason,/expression index/)
  }
})

test('reading connections leaves ordinary reading as it was',()=>{
  const props={A:wire(2),Count:int(7),Items:list([int(1)])}
  const [first,item]=connected(props)
  const before=readProperties(first,item)
  const wired=readWired(first,item)
  assert.deepEqual(wired.values.A,{node:2,output:0})
  assert.equal(readProperties(first,item),before)
  assert.equal(before.values.A,undefined)
  assert.deepEqual(before.unread.map(u=>u.path),['A'])
  const [second,other]=connected(props)
  readWired(second,other)
  assert.deepEqual(readProperties(second,other).values,before.values)
  assert.deepEqual(readProperties(second,other).unread,before.unread)
})

test('with links imports keep their whole path',()=>{
  const pkg=readPackage(asset({exports:[{cls:'Thing',name:'One',props:{Parent:object('/Own/Mats/Middle.Middle'),
    Deep:struct('S',{List:list([object('/Own/Other.Other')])})}}]}),{links:true})
  const {values,refs}=readProperties(pkg,pkg.exports[0])
  const index=refs.get('Parent')
  assert.equal(values.Parent,'Middle')
  assert.equal(objectPath(pkg,index),'/Own/Mats/Middle.Middle')
  assert.equal(objectPath(pkg,refs.get('Deep.List[0]')),'/Own/Other.Other')
  const entry=pkg.importTable[-1-index]
  assert.deepEqual([entry.className,entry.name,entry.outer<0],['Object','Middle',true])
  assert.equal(objectPath(pkg,0),undefined)
  assert.equal(objectPath(pkg,1),undefined)
  // Three and four levels: one ':' after the object, then dots.
  const add=(name,outer)=>-pkg.importTable.push({className:'Object',name,outer})
  const sub=add('Sub',index)
  assert.equal(objectPath(pkg,sub),'/Own/Mats/Middle.Middle:Sub')
  assert.equal(objectPath(pkg,add('Inner',sub)),'/Own/Mats/Middle.Middle:Sub.Inner')
  // A loop of outers ends.
  entry.outer=index
  assert.equal(objectPath(pkg,index),undefined)
})

test('without links nothing of the imports but their names is read or kept',()=>{
  const bytes=asset({exports:[{cls:'Thing',name:'One',props:{Parent:object('/Own/A.A')}}]})
  const [pkg,item]=open(bytes)
  assert(!('importTable' in pkg))
  assert(!('refs' in readProperties(pkg,item)))
  // The class name of the first import, which only links need.
  const at=name=>pkg.names.indexOf(name)
  const entry=Buffer.from(new Int32Array([at('/Script/CoreUObject'),0,at('Class'),0,0,at('Thing'),0]).buffer)
  const damaged=patch(bytes,Buffer.from(bytes).indexOf(entry)+8,1e9)
  assert.equal(readPackage(damaged).imports[0],'Thing')
  assert.throws(()=>readPackage(damaged,{links:true}),/name index/)
})

test('the references of one asset are limited, and only a read with links counts them',()=>{
  const reference=object('/Own/A.A')
  assert(maxRefs<=maxItems)
  const bytes=asset({exports:[
    {cls:'Thing',name:'One',props:{Many:list(Array(maxRefs-1).fill(reference)),Last:reference,Over:reference,After:int(1)}},
    {cls:'Thing',name:'Two',props:{More:reference,After:int(2)}}]})
  const pkg=readPackage(bytes,{links:true})
  const [first,second]=pkg.exports.map(item=>readProperties(pkg,item))
  assert.equal(first.refs.size,maxRefs)
  assert.equal(first.values.Last,'A')
  assert.deepEqual([first.values.After,second.values.After,second.refs.size],[1,2,0])
  assert.deepEqual([...first.unread,...second.unread].map(u=>u.path),['Over','More'])
  assert.match(second.unread[0].reason,/more than 65536 references/)
  // Connections are read with their own count.
  assert.equal(readWired(pkg,pkg.exports[1]).values.More,'A')
  const [plain,item]=open(bytes)
  assert.equal(readProperties(plain,item).values.Over,'A')
})
