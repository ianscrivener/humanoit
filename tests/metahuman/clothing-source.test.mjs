// Synthetic clothing of a character: a wardrobe item, its outfit, the meshes
// and a material with a graph. Nothing here comes from a real garment.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readCharacterClothing,clothingLimits} from '../../src/metahuman/clothing-source.js'
import {bakeLimits} from '../../src/metahuman/material-bake.js'
import {readPackage} from '../../src/metahuman/uasset.js'
import {asset,textureAsset,container,Out,int,bool,float,struct,list,object,soft,itemStruct,wire,enumValue,nameValue,
  rawHash,decompress} from './fixture.mjs'

const folder='/Game/Outfits/Shirt/'
const at=(name,sub='')=>folder+sub+name+'.'+name

// A FMeshDescription. elements: [name, number, [[attribute, type, extent, values]]].
const sizes=[16,12,8,4,4,1,0,80]
const write=[,(w,x)=>w.f32(x),(w,x)=>w.f32(x),,(w,x)=>w.i32(x),(w,x)=>w.u8(x)]
// counted: names as newer engines store them, with a second count; written and
// stored override the two counts.
function attribute(w,number,[name,type,extent,values,channels=1],{chunkCount,counted,written,stored}={}){
  w.string(name).u32(type).u32(extent).i32(number).i32(channels)
  for(let channel=0;channel<channels;channel++){
    if(type===6){
      w.i32(extent).i32(written??values.length)
      if(counted)w.i32(stored??values.length)
      for(const value of values)w.string(value)
    }else if(extent){
      // Vectors are given as flat floats.
      w.i32(extent).i32(sizes[type]).i32(values.length/(type<3?sizes[type]/4:1))
      for(const value of values)write[type](w,value)
    }else{
      const chunks=Math.ceil(values.length/256)
      w.i32(chunkCount??chunks)
      for(let c=0;c<chunks;c++){
        const part=values.slice(256*c,256*c+256),flat=part.flat()
        w.i32(flat.length)
        for(const x of flat)w.u32(x)
        w.i32(part.length)
        let start=0
        for(const list of part){w.i32(start);start+=list.length}
        for(const list of part)w.i32(list.length)
        for(const list of part)w.i32(list.length)
      }
      w.i32(values.length).i32(0)
    }
  }
  // The default value and the flags, once per attribute.
  if(type===6)w.string('None')
  else w.raw(new Uint8Array(type===5?4:sizes[type]))
  w.u32(32)
}
function description(elements,{bitCount,hole,...options}={}){
  const w=new Out().i32(elements.length)
  for(const [name,number,attributes] of elements){
    w.string(name).i32(1).i32(bitCount?.[name]??number)
    for(let i=0;i<number;i+=32){
      let mask=number-i<32?2**(number-i)-1:0xffffffff
      if(hole===name&&!i)mask-=1
      w.u32(mask)
    }
    w.i32(0).i32(number).i32(attributes.length)
    for(const a of attributes)attribute(w,number,a,options)
  }
  return w.done()
}

const weight=(joint,value)=>(joint<<16|value)>>>0
// Two triangles of a square. The second one gives vertex 0 another UV.
const garmentMesh=()=>({
  positions:[0,0,100, 10,0,100, 10,0,110, 0,0,110],
  vertexIndex:[0,1,2,0,2,3],
  uv:[0,0, 1,0, 1,1, .5,0, 1,1, 0,1],
  corners:[0,1,2,3,4,5],
  weights:[[weight(0,65535)],[weight(0,100),weight(1,100)],[weight(1,7)],[weight(2,65535)]],
  groups:['Slot']
})
const garmentDescription=(m,options)=>description([
  ['Vertices',m.positions.length/3,[['Position ',1,1,m.positions],['SkinWeights',4,0,m.weights]]],
  ['VertexInstances',m.vertexIndex.length,[['VertexIndex',4,1,m.vertexIndex],['TextureCoordinate',2,1,m.uv]]],
  ['Edges',1,[['IsHard',5,1,[0]]]],
  ['Triangles',m.corners.length/3,[['VertexInstanceIndex',4,3,m.corners]]],
  ['PolygonGroups',m.groups.length,[['ImportedMaterialSlotName',6,1,m.groups]]]
],options)
// The body which the outfit was made on. Its mesh is never unpacked.
const body=description([['Vertices',1,[['Position ',1,1,[0,0,0]]]]])

const joints=()=>[['root',-1],['spine',0],['neck',1]]
const skeletalMesh=({mesh,counts,skeleton=joints(),pose=[0,0,0,1,0,0,5,1,1,1],slots=1,jointCount,cut,record,userData})=>{
  let names
  const keep=[['IntProperty'],0,(w,p)=>{names=p;w.i32(0)}]
  return asset({exports:[
    {cls:'SkeletalMesh',name:'Mesh',props:{Kept:keep,SourceModels:list([struct('SkeletalMeshSourceModel',{
      VertexCount:int(counts[0]),TriangleCount:int(counts[1]),
      MeshDescriptionBulkData:[['ObjectProperty'],0,w=>w.i32(2)]})])},get tail(){
      const w=new Out().raw(new Uint8Array(58)).i32(slots)
      for(let i=0;i<Math.min(slots,3);i++){
        w.i32(0);names.name(w,'Slot');w.i32(1);names.name(w,'Slot')
        w.raw(new Uint8Array(28))
      }
      w.i32(jointCount??skeleton.length)
      for(const [name,parent] of skeleton){names.name(w,name);w.i32(parent).string(name)}
      w.i32(skeleton.length)
      for(let i=0;i<skeleton.length;i++)for(const x of pose)w.num('setFloat64',8,x)
      return w.done().subarray(0,cut)
    }},
    {cls:'SkeletalMeshDescriptionBulkData',name:'SkeletalMeshDescriptionBulkData_0',
      records:[{raw:mesh,...record}],tail:new Uint8Array(20)},
    ...userData?[{cls:'ChaosOutfitAssetBodyUserData',name:'UserData'}]:[]
  ]})
}

const one=(cls,name,props)=>asset({exports:[{cls,name,props}]})
const uses=paths=>list(paths.map(object))
const parameter=(name,more)=>({ParameterInfo:struct('MaterialParameterInfo',{Name:nameValue(name)}),...more})
const textureValue=(name,target)=>struct('TextureParameterValue',parameter(name,{ParameterValue:object(at(target))}))
const override=props=>({BasePropertyOverrides:struct('MaterialInstanceBasePropertyOverrides',props)})
const unreadable=[['TextProperty'],0,w=>w.i32(0)]

// Pixels stored as BGRA, each of the same or given by its number.
const stored=(side,pixel,bytes=4)=>Uint8Array.from({length:side*side*bytes},(_,i)=>pixel(i/bytes|0)[i%bytes])
const map=(name,side,pixel,more={})=>textureAsset({name,width:side,height:side,
  stored:stored(side,pixel,more.format==='TSF_G8'?1:more.format==='TSF_RGBA16'?8:4),...more})
// The sides differ, so that a test can fail the buffer of one texture.
const sides={D:5,N:3,ORM:7,Mask:9}
const packedSize=name=>4*sides[name]**2
const input=(node,type,mask)=>wire(node,{type,mask,value:w=>{
  if(type==='ColorMaterialInput')w.raw(new Uint8Array(4))
  else for(let i=type==='ScalarMaterialInput'?1:3;i>0;i--)w.f32(0)
}})
const outputs={BaseColor:input(3,'ColorMaterialInput'),Normal:input(5,'VectorMaterialInput'),
  AmbientOcclusion:input(4,'ScalarMaterialInput',[0]),Roughness:input(4,'ScalarMaterialInput',[1]),
  Metallic:input(4,'ScalarMaterialInput',[2])}
const node=(cls,name,props)=>({cls:'MaterialExpression'+cls,name,props})
const texture=(name,key,target,sampler)=>node('TextureSampleParameter2D',name,{ParameterName:nameValue(key),
  Texture:object(at(target)),...sampler&&{SamplerType:enumValue('EMaterialSamplerType',sampler)}})

function outfitFiles({mesh=garmentMesh(),meshBytes,garment={},connected=outputs,named=false,mask=true,userData=true,
  bodies,master={TwoSided:bool(true)},instance={},textures={},files={},nodes=[],extra={}}={}){
  const all={
    'WI_Shirt.uasset':asset({exports:[{cls:'MetaHumanWardrobeItem',name:'WI_Shirt',props:{PrincipalAsset:soft(at('OA'))}},
      ...mask?[{cls:'MetaHumanOutfitEditorPipeline',name:'Pipeline',props:{
        BodyHiddenFaceMapTexture:struct('HiddenFaces',{Texture:object(at('Mask'))})}}]:[]]}),
    'OA.uasset':one('ChaosOutfitAsset','OA',{...bodies&&{Bodies:uses(bodies)},
      Materials:list([struct('SkeletalMaterial',{MaterialInterface:object(at('MI'))})]),
      Cloth:uses([at('Garment','Meshes/'),at('Body','Meshes/')]),...extra}),
    'Meshes/Garment.uasset':skeletalMesh({mesh:meshBytes??garmentDescription(mesh),counts:[4,2],...garment}),
    'Meshes/Body.uasset':skeletalMesh({mesh:body,counts:[1,1],userData}),
    'MI.uasset':one('MaterialInstanceConstant','MI',{Parent:object(at('M')),...instance}),
    'M.uasset':asset({exports:[
      {cls:'Material',name:'M',props:master},
      {cls:'MaterialEditorOnlyData',name:'MEditorOnlyData',props:connected},
      // Without the parameter names nothing stands for an output which fails.
      texture('S0',named?'Basecolor':'ColourInput','D'),
      texture('S1',named?'ORM':'PackedInput','ORM'),
      texture('S2','Normal','N','SAMPLERTYPE_Normal'),
      ...nodes
    ]}),
    'D.uasset':map('D',sides.D,p=>[p%2*200,0,100,255]),
    'N.uasset':map('N',sides.N,()=>[10,40,70,255],{settings:'TC_Normalmap',props:{SRGB:bool(false)}}),
    'ORM.uasset':map('ORM',sides.ORM,p=>[p%2*30,60,90,255],{props:{SRGB:bool(false)}}),
    'Mask.uasset':map('Mask',sides.Mask,p=>[0,0,p%2*255,255]),
    ...textures,...files
  }
  for(const [name,bytes] of Object.entries(all))if(!bytes)delete all[name]
  return all
}
const character=(all,changes={})=>({
  files:new Map(Object.entries(all).map(([name,bytes])=>[name,bytes.length])),
  read:name=>{if(!all[name])throw Error('missing entry');return all[name]},
  folder:folder.toLowerCase(),...changes
})
const pixelsOf=({width,height,data})=>({bytes:data.slice(),width,height})
const worn={slot:'Outfits',item:at('WI_Shirt')}
const readPackaged=(pkg,items=[worn],options)=>
  readCharacterClothing(pkg,items,{decompress,hash:rawHash,encode:pixelsOf,...options})
const readItems=(all,items,options)=>readPackaged(character(all),items,options)
const readItem=async(changes,options)=>(await readItems(outfitFiles(changes),[worn],options))[0]
const clothingOf=async(changes,options)=>{
  const out=await readItem(changes,options)
  assert.equal(out.reason,undefined)
  return out.clothing
}
const refused=async(changes,pattern)=>assert.match((await readItem(changes)).reason??'',pattern)
const edited=change=>{const mesh=garmentMesh();change(mesh);return {mesh}}
const failing=(size,error=()=>Error('bad block'))=>packed=>{
  if(packed.rawSize===size)throw error()
  return decompress(packed)
}
const busy=()=>Object.assign(Error('The decompressor is busy.'),{code:'decompressor'})
const reasons=clothing=>clothing.report.map(r=>r.reason)
const sizesOf=({maps})=>Object.values(maps).map(map=>map.width)
const firstPixel=map=>[...map.bytes.subarray(0,3)]
const grey=clothing=>assert.deepEqual([clothing.maps.baseColor.width,...firstPixel(clothing.maps.baseColor)],
  [bakeLimits.constantSize,128,128,128])

test('an item of a character gives its garment, skeleton, hidden skin and baked maps',async()=>{
  const out=await readItem()
  assert.deepEqual([out.item,out.slot],[worn.item,'Outfits'])
  assert.ok(['WI_Shirt.uasset','OA.uasset','Meshes/Garment.uasset','Mask.uasset','D.uasset','M.uasset']
    .every(name=>out.used.includes(name)))
  const {clothing}=out
  assert.deepEqual(Object.keys(clothing),['name','garment','skeleton','bodyMask','maps','material','report'])
  assert.equal(clothing.name,'Shirt')
  const g=clothing.garment
  assert.deepEqual(Object.keys(g),['triangles','meshVertex','positions','uv','skin'])
  assert.deepEqual([...g.meshVertex],[0,1,2,0,3])
  assert.deepEqual([...g.triangles],[0,1,2,3,2,4])
  assert.deepEqual([...g.positions.subarray(9,12)],[0,0,100])
  assert.deepEqual([...g.uv.subarray(6,8)],[.5,0])
  assert.equal(g.skin.influences,2)
  assert.deepEqual([...g.skin.indices],[0,0,0,1,1,0,2,0])
  assert.deepEqual([...g.skin.weights],[1,0,.5,.5,1,0,1,0])
  assert.deepEqual(clothing.skeleton[2],{name:'neck',parent:1,rotation:[0,0,0,1],translation:[0,0,5]})
  assert.deepEqual([clothing.bodyMask.width,...clothing.bodyMask.data.subarray(0,3)],[9,0,255,0])
  assert.deepEqual(sizesOf(clothing),[5,3,7])
  assert.deepEqual(Object.keys(clothing.maps.baseColor),['bytes','width','height'])
  assert.deepEqual(firstPixel(clothing.maps.baseColor),[100,0,0])
  assert.deepEqual(firstPixel(clothing.maps.orm),[90,60,0])
  assert.deepEqual(clothing.material,{twoSided:true})
  assert.deepEqual(clothing.report,[{part:'outfit',read:'read',use:'applied',source:worn.item,
    reason:'Mesh and weights are read from the package.'}])
})

test('the body is told by its own data or named by the outfit, and is not unpacked',async()=>{
  await clothingOf({userData:false,bodies:[at('Body','Meshes/')]})
  await clothingOf({extra:{Cloth:uses([at('Garment','Meshes/')])}})
  assert.equal((await readItem({userData:false})).reason,'Expected one garment mesh, found 2.')
  assert.equal((await readItem({extra:{Cloth:uses([at('Body','Meshes/')])}})).reason,'Expected one garment mesh, found 0.')
  const clothing=await clothingOf({},{decompress:failing(body.length)})
  assert.equal(clothing.report.length,1)
})

test('the hidden skin map is null when there is none or it has another format',async()=>{
  assert.equal((await clothingOf({mask:false})).bodyMask,null)
  const deep=await clothingOf({textures:{'Mask.uasset':map('Mask',sides.Mask,()=>Array(8).fill(0),{format:'TSF_RGBA16'})}})
  assert.equal(deep.bodyMask,null)
  assert.ok(reasons(deep).includes('The hidden skin map has an unexpected format.'))
})

test('a buffer of one map or of the hidden skin costs only that',async()=>{
  const colour=await clothingOf({},{decompress:failing(packedSize('D'))})
  grey(colour)
  assert.ok(colour.maps.normal&&colour.maps.orm&&colour.bodyMask)
  const normal=await clothingOf({},{decompress:failing(packedSize('N'))})
  assert.equal(normal.maps.normal,null)
  assert.ok(normal.maps.orm)
  const mask=await clothingOf({},{decompress:failing(packedSize('Mask'))})
  assert.equal(mask.bodyMask,null)
  assert.ok(mask.maps.baseColor)
})

test('an item which cannot be read costs that item only',async()=>{
  const all=outfitFiles({files:{
    'WI_Other.uasset':one('MetaHumanWardrobeItem','WI_Other',{PrincipalAsset:soft(at('Gone'))}),
    // The reference of engine 5.8 is a struct.
    'WI_New.uasset':one('MetaHumanWardrobeItem','WI_New',{PrincipalAsset:itemStruct(at('OA'))})}})
  const items=[{slot:'Outfits',item:at('WI_Other')},{slot:'Tops',item:at('WI_New')},{slot:'Outfits',item:at('Lost')},worn]
  const [other,newer,lost,good]=await readItems(all,items)
  assert.deepEqual(other,{...items[0],reason:'The outfit of this item is not in the package.'})
  assert.equal(newer.clothing.name,'New')
  assert.equal(lost.reason,'The file is not in the package.')
  assert.ok(good.clothing)
  const broken=await readItem({},{decompress:failing(garmentDescription(garmentMesh()).length)})
  assert.match(broken.reason,/bad block/)
  const [nowhere]=await readPackaged(character(outfitFiles(),{folder:null}))
  assert.equal(nowhere.reason,'The location of the files is not determined.')
  const outfit={cls:'ChaosOutfitAsset',props:{}}
  await refused({files:{'OA.uasset':asset({exports:[{...outfit,name:'A'},{...outfit,name:'B'}]})}},/Only outfit items/)
})

test('a second mesh, also one which cannot be read, fails the item',async()=>{
  const more={More:uses([at('Second','Meshes/')])}
  await refused({extra:more,files:{'Meshes/Second.uasset':skeletalMesh({mesh:body,counts:[1,1]})}},/found 2\./)
  await refused({extra:more,files:{'Meshes/Second.uasset':new Uint8Array(40)}},/^A referenced file is damaged: Second\.$/)
})

// Gives an imported object another class, in the bytes of the import table. The
// file has to have the class among its names.
function retype(bytes,name,cls){
  const {names,importTable}=readPackage(bytes,{links:true}),out=bytes.slice(),v=new DataView(out.buffer)
  const item=importTable.find(x=>x.name===name&&x.className==='Object')
  const wanted=[names.indexOf('Object'),0,item.outer,names.indexOf(name),0]
  const found=[]
  for(let at=0;at+20<=out.length;at++)if(wanted.every((x,i)=>v.getInt32(at+4*i,true)===x))found.push(at)
  assert.equal(found.length,1)
  assert.ok(names.includes(cls))
  v.setInt32(found[0],names.indexOf(cls),true)
  return out
}
// A damaged ORM map which the material imports as an object of this class.
const damagedMap=cls=>{
  const material=outfitFiles({master:{[cls]:bool(false)}})['M.uasset']
  return {'ORM.uasset':new Uint8Array(40),'M.uasset':retype(material,'ORM',cls)}
}

test('a damaged file costs a row only when it is imported as a texture or material',async()=>{
  for(const cls of ['Texture2D','Material','MaterialInstanceConstant']){
    const clothing=await clothingOf({files:damagedMap(cls)})
    assert.equal(clothing.maps.orm,null)
    assert.ok(reasons(clothing).some(r=>/not an asset package/.test(r)),cls)
  }
  await refused({files:damagedMap('StaticMesh')},/damaged: ORM/)
  // Every importer counts.
  await refused({files:damagedMap('Texture2D'),instance:{Extra:object(at('ORM'))}},/damaged: ORM/)
  // Without its outer the object no longer belongs to the file, which leaves
  // only the import of the package.
  const files=damagedMap('Texture2D'),{names,importTable}=readPackage(files['M.uasset'],{links:true})
  const item=importTable.find(x=>x.name==='ORM'),v=new DataView(files['M.uasset'].buffer)
  const wanted=[names.indexOf('Texture2D'),0,item.outer,names.indexOf('ORM'),0]
  let found=0
  while(!wanted.every((x,i)=>v.getInt32(found+4*i,true)===x))found++
  v.setInt32(found+8,0,true)
  await refused({files},/damaged: ORM/)
})

test('used names the entries which the package gave',async()=>{
  const pkg=character(outfitFiles())
  const [out]=await readPackaged({...pkg,read:entry=>{
    if(entry==='Mask.uasset')throw Error('damaged entry')
    return pkg.read(entry)
  }})
  assert.equal(out.clothing.bodyMask,null)
  assert.ok(reasons(out.clothing).includes('damaged entry'))
  assert.ok(!out.used.includes('Mask.uasset'))
  assert.ok(out.used.includes('D.uasset'))
  // One which was given but cannot be parsed was taken all the same.
  const unparsed=await readItem({textures:{'Mask.uasset':new Uint8Array(40)}})
  assert.ok(unparsed.used.includes('Mask.uasset'))
})

test('without a decompressor the item fails at once and nothing more is asked for',async()=>{
  let asked=0
  const out=await readItem({},{decompress:packed=>{
    asked++
    if(packed.rawSize===packedSize('Mask'))throw busy()
    return decompress(packed)
  }})
  assert.equal(out.reason,'The decompressor is busy.')
  // The garment mesh and the hidden skin.
  assert.equal(asked,2)
})

test('a colour which cannot be baked comes from the texture named for it, or is grey',async()=>{
  const without={...outputs}
  delete without.BaseColor
  const own=await clothingOf({connected:without,named:true})
  assert.equal(own.maps.baseColor.width,sides.D)
  assert.deepEqual(firstPixel(own.maps.baseColor),[100,0,0])
  for(const D of [map('D',sides.D,()=>[7],{format:'TSF_G8'}),map('D',sides.D,()=>[7,7,7,255],{props:{SRGB:bool(false)}})]){
    const none=await clothingOf({connected:without,named:true,textures:{'D.uasset':D}})
    grey(none)
    assert.deepEqual(none.report[1],{part:'outfit colour',read:'unread',use:'replaced',source:worn.item,
      reason:'A neutral grey stands for the colour.'})
    assert.ok(reasons(none).some(r=>/is not a colour map/.test(r)))
  }
})

test('a missing parent leaves the textures and sides which were named before it',async()=>{
  const instance={Parent:object(at('Gone')),TextureParameterValues:list([textureValue('Basecolor','D')]),
    ...override({bOverride_TwoSided:bool(true),TwoSided:bool(false)})}
  const clothing=await clothingOf({instance})
  assert.equal(clothing.maps.baseColor.width,sides.D)
  assert.deepEqual(firstPixel(clothing.maps.baseColor),[100,0,0])
  assert.equal(clothing.material.twoSided,false)
  assert.equal(reasons(clothing).filter(r=>r==='A parent of the material is not in the package.').length,1)
  assert.ok(!reasons(clothing).includes('The material has no master.'))
})

test('a material which is missing, has no master or loops has its reason',async()=>{
  const material=(Materials,changes)=>clothingOf({...changes,
    extra:{Materials:list([struct('SkeletalMaterial',{MaterialInterface:object(Materials)})])}})
  for(const [clothing,reason] of [
    [await material(at('Gone')),'The material is not in the package.'],
    [await material(null),'The outfit refers to no material.'],
    [await clothingOf({instance:{Parent:object(null)}}),'The material has no master.'],
    [await clothingOf({instance:{Parent:object(at('MI'))}}),'The material parents form a loop or are too deep.']
  ]){
    assert.ok(reasons(clothing).includes(reason),reason)
    grey(clothing)
    assert.equal(clothing.material.twoSided,null)
  }
})

test('two sided is the nearest override, the base material, or unknown',async()=>{
  const sided=async changes=>(await clothingOf(changes)).material.twoSided
  const off=override({bOverride_TwoSided:bool(true),TwoSided:bool(false)})
  const gone={Parent:object(at('Gone'))}
  assert.equal(await sided(),true)
  assert.equal(await sided({master:{TwoSided:bool(false)}}),false)
  // An absent property of the base is false.
  assert.equal(await sided({master:{}}),false)
  assert.equal(await sided({instance:off}),false)
  assert.equal(await sided({instance:override({bOverride_TwoSided:bool(true),TwoSided:bool(true)}),
    master:{TwoSided:bool(false)}}),true)
  // A value without its override does not count.
  assert.equal(await sided({instance:override({TwoSided:bool(false)})}),true)
  assert.equal(await sided({instance:override({bOverride_TwoSided:bool(false),TwoSided:bool(false)})}),true)
  // Read before the chain broke.
  assert.equal(await sided({instance:{...off,...gone}}),false)
  assert.equal(await sided({instance:gone}),null)
  assert.equal(await sided({instance:override({bOverride_TwoSided:unreadable})}),null)
  assert.equal(await sided({instance:override({bOverride_TwoSided:bool(true),TwoSided:unreadable})}),null)
  assert.equal(await sided({instance:{BasePropertyOverrides:unreadable}}),null)
  assert.equal(await sided({master:{TwoSided:unreadable}}),null)
  // Beyond the named ones nothing tells which properties were not read.
  const many=Object.fromEntries(Array.from({length:257},(_,i)=>['u'+i,unreadable]))
  assert.equal(await sided({instance:many}),null)
  assert.equal(await sided({master:many}),null)
})

test('the normal map turns green up unless the texture does it',async()=>{
  assert.deepEqual(firstPixel((await clothingOf()).maps.normal),[70,215,10])
  const flipped=await clothingOf({textures:{'N.uasset':map('N',sides.N,()=>[10,40,70,255],
    {settings:'TC_Normalmap',props:{SRGB:bool(false),bFlipGreenChannel:bool(true)}})}})
  assert.deepEqual(firstPixel(flipped.maps.normal),[70,40,10])
  assert.equal(flipped.report.length,1)
})

test('a normal map with too few channels or on another UV set is not used',async()=>{
  const flat=await clothingOf({textures:{'N.uasset':map('N',sides.N,()=>[7],{format:'TSF_G8'})}})
  assert.equal(flat.maps.normal,null)
  assert.ok(reasons(flat).includes('The normal texture has too few channels.'))
  const other=texture('S3','Normal','N','SAMPLERTYPE_Normal')
  other.props.ConstCoordinate=int(1)
  const out=await clothingOf({connected:{...outputs,Normal:input(6,'VectorMaterialInput')},nodes:[other]})
  assert.equal(out.maps.normal,null)
  assert.ok(reasons(out).includes('A texture uses another UV set.'))
})

test('one output which is not read does not shrink the others',async()=>{
  for(const Metallic of [input(6,'ScalarMaterialInput'),wire(99,{type:'ScalarMaterialInput',value:w=>w.f32(0)})]){
    const out=await clothingOf({connected:{...outputs,Metallic},nodes:[node('Fresnel','F',{})]})
    assert.equal(out.maps.orm.width,7)
    assert.deepEqual(firstPixel(out.maps.orm),[90,60,0])
    assert.ok(out.report.some(r=>r.part==='outfit metalness'))
  }
  // The texture which fills in keeps its size beside constants.
  const out=await clothingOf({named:true,textures:{'ORM.uasset':map('ORM',100,()=>[30,60,90,255],{props:{SRGB:bool(false)}})},
    connected:{AmbientOcclusion:input(6,'ScalarMaterialInput'),Roughness:input(7,'ScalarMaterialInput')},
    nodes:[node('Fresnel','F',{}),node('Constant','C',{R:float(1)})]})
  assert.equal(out.maps.orm.width,100)
  assert.deepEqual(firstPixel(out.maps.orm),[90,255,0])
})

test('the grey comes first, and rows which are cut are counted',async()=>{
  const long={slot:'Outfits',item:folder+'WI_Shirt.'+'W'.repeat(400)}
  const [out]=await readItems(outfitFiles({connected:{},textures:{'Mask.uasset':null}}),[long])
  const {report}=out.clothing
  assert.equal(report.length,4)
  assert.equal(report[1].reason,'A neutral grey stands for the colour.')
  assert.equal(report[3].part,'outfit notes')
  assert.match(report[3].reason,/^\d+ more notes are left out\.$/)
  assert.ok(report.every(row=>row.source===long.item.slice(0,300)&&!('first' in row)))
})

test('changed texture settings and maps cut to the limit are told',async()=>{
  const changed=await clothingOf({textures:{'D.uasset':map('D',sides.D,p=>[p%2*200,0,100,255],
    {props:{AdjustBrightness:float(2)}})}})
  assert.ok(reasons(changed).includes('Texture settings not applied: AdjustBrightness.'))
  const limit=bakeLimits.size
  bakeLimits.size=2
  try{
    const small=await clothingOf()
    assert.equal(small.maps.baseColor.width,2)
    assert.ok(reasons(small).includes('Maps above 2 pixels are reduced.'))
  }finally{bakeLimits.size=limit}
  const reduced=await clothingOf({},{encode:image=>({...pixelsOf(image),deviation:'reduced from 9 to 3'})})
  assert.ok(reasons(reduced).includes('A map is reduced from 9 to 3.'))
  assert.equal(reduced.maps.normal.deviation,'reduced from 9 to 3')
})

test('an item whose maps pass the total of the encoded ones is left out',async()=>{
  // The bytes of each of the three maps of an item; only their number counts.
  const each=[10e6,30e6,20e6]
  let made=0
  const encode=({width,height})=>({bytes:{length:each[made++/3|0]},width,height})
  const items=await readItems(outfitFiles(),[worn,worn,worn],{encode})
  assert.deepEqual(items[1],{...worn,reason:'The maps of the clothing are above 100 MB.'})
  // What was refused takes nothing, so the later one still fits.
  assert.ok(items[0].clothing&&items[2].clothing)
})

test('textures above the budget of an item are not unpacked, the next item has its own',async()=>{
  const budget=clothingLimits.pixels
  // The hidden skin and the colour.
  clothingLimits.pixels=packedSize('Mask')+packedSize('D')
  try{
    const unpacked=[]
    const items=await readItems(outfitFiles(),[worn,worn],
      {decompress:packed=>{unpacked.push(packed.rawSize);return decompress(packed)}})
    for(const {clothing} of items){
      assert.deepEqual(firstPixel(clothing.maps.baseColor),[100,0,0])
      assert.equal(clothing.maps.orm,null)
      assert.ok(reasons(clothing).some(r=>/textures of this item are above/.test(r)))
    }
    assert.ok(!unpacked.includes(packedSize('N'))&&!unpacked.includes(packedSize('ORM')))
    assert.equal(unpacked.filter(size=>size===packedSize('D')).length,2)
  }finally{clothingLimits.pixels=budget}
})

const within=async(pixels,run)=>{
  const budget=clothingLimits.pixels
  clothingLimits.pixels=pixels
  try{return await run()}finally{clothingLimits.pixels=budget}
}
// Writes another unpacked size into the trailer entry of the one payload.
function claiming(bytes,rawSize){
  const out=bytes.slice(),v=new DataView(out.buffer)
  const [[id,listed]]=readPackage(bytes).trailer
  const hex=at=>Buffer.from(out.subarray(at,at+20)).toString('hex')
  const found=[]
  // The id, the offset, the stored size and the unpacked size.
  for(let at=0;at+44<=out.length;at++)if(hex(at)===id&&v.getBigInt64(at+36,true)===BigInt(listed.rawSize))found.push(at)
  assert.equal(found.length,1)
  v.setBigInt64(found[0]+36,BigInt(rawSize),true)
  return out
}

test('a texture above the budget does not use it up for the next one',async()=>{
  assert.ok(packedSize('Mask')>packedSize('D'))
  const clothing=await within(packedSize('D'),()=>clothingOf())
  assert.equal(clothing.bodyMask,null)
  assert.ok(reasons(clothing).some(r=>/textures of this item are above/.test(r)))
  assert.deepEqual(firstPixel(clothing.maps.baseColor),[100,0,0])
})

test('a negative size is refused and does not lift the budget',async()=>{
  const Mask=claiming(map('Mask',sides.Mask,()=>[0,0,0,255]),-(2**30))
  const clothing=await within(packedSize('D')-1,()=>clothingOf({textures:{'Mask.uasset':Mask}}))
  assert.equal(clothing.bodyMask,null)
  grey(clothing)
  assert.ok(reasons(clothing).includes('A texture file lists a negative size.'))
})

test('a map at the first UV set times a parameter of one is read by its pixels',async()=>{
  const sampled=texture('S3','ScaledInput','D')
  sampled.props.Coordinates=wire(7)
  const clothing=await clothingOf({connected:{...outputs,BaseColor:input(6,'ColorMaterialInput')},nodes:[sampled,
    node('Multiply','Scaled',{A:wire(8),B:wire(9)}),node('TextureCoordinate','UV',{}),
    node('ScalarParameter','Scale',{ParameterName:nameValue('UVScale'),DefaultValue:float(1)})]})
  const colour=clothing.maps.baseColor
  assert.equal(colour.width,sides.D)
  // The first two pixels differ, as they do in the texture.
  assert.deepEqual([...colour.bytes.subarray(0,7)],[100,0,0,255,100,0,200])
  assert.equal(clothing.report.length,1)
})

test('work above the limit and a damaged graph give their reason, not a lack of memory',async()=>{
  const work=bakeLimits.work
  bakeLimits.work=1
  try{
    const out=await clothingOf()
    grey(out)
    assert.ok(reasons(out).includes('The material takes too much work to bake.'))
  }finally{bakeLimits.work=work}
  const loop=node('Add','A',{A:wire(6)})
  for(const nodes of [[loop],[node('Constant','C',{R:nameValue('long')})]]){
    const out=await clothingOf({connected:{...outputs,BaseColor:input(6,'ColorMaterialInput')},nodes})
    grey(out)
    assert.ok(reasons(out).every(r=>!/memory/.test(r)))
    assert.ok(reasons(out).some(r=>/loop|not a finite number/.test(r)))
  }
  const full=await readItem({},{encode:()=>{throw new RangeError('Array buffer allocation failed')}})
  assert.equal(full.reason,'Not enough memory to read this item.')
})

test('a mesh cut at any place is refused',async()=>{
  const whole=garmentDescription(garmentMesh())
  for(let size=1;size<whole.length;size+=3)
    await refused({meshBytes:whole.subarray(0,size)},/truncated|count|left|string|attribute|influence|element|mesh/)
  await refused({meshBytes:new Uint8Array([...whole,0])},/bytes are left/)
  await refused(edited(m=>m.groups.push('Two')),/only one material/)
})

test('a skeleton cut at any place is refused',async()=>{
  const full=outfitFiles()['Meshes/Garment.uasset'].length
  for(let cut=0;cut<500;cut+=7){
    const all=outfitFiles({garment:{cut}})
    if(all['Meshes/Garment.uasset'].length>=full)break
    assert.match((await readItems(all))[0].reason??'',/truncated|count|name index|layout|pose|parent/,'at '+cut)
  }
})

test('the file of a mesh may not be cut and its payload has to match',async()=>{
  const all=outfitFiles()
  for(const name of ['WI_Shirt.uasset','OA.uasset','Meshes/Garment.uasset']){
    const [out]=await readItems({...all,[name]:all[name].subarray(0,all[name].length-9)})
    assert.ok(out.reason,name)
  }
  await refused({garment:{record:{missing:true}}},/payload is not stored/)
  await refused({garment:{record:{id:new Uint8Array(20)}}},/payload id/)
  await refused({garment:{record:{size:clothingLimits.mesh+1}}},/mesh data size/)
  const data=container(garmentDescription(garmentMesh()))
  data[63]^=1
  await refused({garment:{record:{data}}},/does not match its checksum/)
})

test('counts are checked before anything is made for them',async()=>{
  const counted=(name,n)=>({meshBytes:garmentDescription(garmentMesh(),{bitCount:{[name]:n}})})
  await refused(counted('Vertices',2**31-1),/Vertices count/)
  await refused(counted('Vertices',clothingLimits.vertices*9),/Vertices count/)
  await refused(counted('Triangles',200000),/truncated|Triangles/)
  await refused({meshBytes:garmentDescription(garmentMesh(),{chunkCount:2**30})},/attribute chunks/)
  await refused({garment:{jointCount:clothingLimits.joints+1}},/joint count/)
  await refused({garment:{jointCount:1000}},/joint count/)
  await refused({garment:{slots:2**30}},/material slots/)
  await refused({garment:{counts:[5,2]}},/not the one described/)
  await refused({meshBytes:new Out().i32(2**30).done()},/element types/)
})

test('bad indices, weights and numbers are refused',async()=>{
  await refused(edited(m=>{m.corners[0]=6}),/vertex instance index/)
  await refused(edited(m=>{m.corners[0]=-1}),/vertex instance index/)
  await refused(edited(m=>{m.vertexIndex[1]=4}),/vertex index/)
  await refused(edited(m=>{m.weights[0]=[weight(3,1)]}),/joint index/)
  await refused(edited(m=>{m.weights[0]=[weight(0,0),weight(1,0)]}),/without weight/)
  await refused(edited(m=>{m.weights[0]=[]}),/influence count/)
  await refused(edited(m=>{m.positions[0]=NaN}),/finite/)
  await refused(edited(m=>{m.uv[3]=Infinity}),/finite/)
  await refused({meshBytes:garmentDescription(garmentMesh(),{hole:'Vertices'})},/holes/)
})

test('a damaged skeleton is refused',async()=>{
  const skeleton=change=>{const list=joints();change(list);return {garment:{skeleton:list}}}
  await refused(skeleton(s=>{s[2][1]=2}),/joint parent/)
  await refused(skeleton(s=>{s[1][1]=-1}),/joint parent/)
  await refused(skeleton(s=>{s[0][1]=0}),/joint parent/)
  await refused(skeleton(s=>{s[2][0]='Spine'}),/duplicate joint name/)
  await refused({garment:{pose:[0,0,0,2,0,0,0,1,1,1]}},/joint pose/)
  await refused({garment:{pose:[0,0,0,1,NaN,0,0,1,1,1]}},/joint pose/)
  // The scale is not returned but has to be sound.
  await refused({garment:{pose:[0,0,0,1,0,0,0,1,NaN,1]}},/joint pose/)
})

test('twelve influences are read, thirteen are not',async()=>{
  const clothing=await clothingOf(edited(m=>{m.weights[0]=Array(12).fill(weight(0,1))}))
  assert.equal(clothing.garment.skin.influences,12)
  await refused(edited(m=>{m.weights[0]=Array(13).fill(weight(0,1))}),/influence count/)
})

// A mesh of so many vertices, of which the two triangles use the first four.
const grown=number=>edited(m=>{
  while(m.weights.length<number){m.positions.push(0,0,0);m.weights.push([weight(0,1)])}
})

test('skin weights beyond the first chunk are read',async()=>{
  const changes=grown(301)
  changes.mesh.weights[300]=[weight(2,1)]
  const {skin}=(await clothingOf({...changes,garment:{counts:[301,2]}})).garment
  assert.equal(skin.indices[300*skin.influences],2)
})

test('the garment is limited to 40000 vertices and 80000 triangles',async()=>{
  const vertices=n=>({...grown(n),garment:{counts:[n,2]}})
  await clothingOf(vertices(40000))
  await refused(vertices(40001),/vertex count/)
  const triangles=n=>({...edited(m=>{m.corners=Array.from({length:3*n},(_,i)=>i%3)}),garment:{counts:[4,n]}})
  assert.equal((await clothingOf(triangles(80000))).garment.triangles.length,240000)
  await refused(triangles(80001),/triangle count/)
})

test('the vertices which seams split are limited too',async()=>{
  // Four vertices, and a UV of its own for every vertex instance.
  const seams=number=>{
    const corners=3*Math.ceil(number/3)
    return {...edited(m=>{
      m.vertexIndex=Array.from({length:number},(_,i)=>i%4)
      m.uv=Array.from({length:2*number},(_,i)=>i%2?0:i>>1)
      m.corners=Array.from({length:corners},(_,i)=>i%number)
    }),garment:{counts:[4,corners/3]}}
  }
  assert.equal((await clothingOf(seams(40000))).garment.meshVertex.length,40000)
  await refused(seams(40001),/vertex count/)
})

// A second sample of the normal texture, tiled. Its numbers are 6 and 7.
const tiled=()=>{
  const sample=texture('S3','Normal','N','SAMPLERTYPE_Normal')
  sample.props.Coordinates=wire(7)
  return [sample,node('TextureCoordinate','UV',{UTiling:float(4)})]
}

test('a normal map which is only repeated is not applied over the whole garment',async()=>{
  const out=await clothingOf({connected:{...outputs,Normal:input(6,'VectorMaterialInput')},nodes:tiled()})
  assert.equal(out.maps.normal,null)
  assert.ok(reasons(out).includes('The normal map is repeated, which is not applied.'))
})

test('a normal texture sampled plainly and repeated is used as it is',async()=>{
  // With a second plain normal map the name decides.
  const nodes=[...tiled(),texture('S4','OtherNormal','D','SAMPLERTYPE_Normal'),
    node('Add','Both',{A:wire(5),B:wire(6)}),node('Add','All',{A:wire(9),B:wire(8)})]
  const out=await clothingOf({connected:{...outputs,Normal:input(10,'VectorMaterialInput')},nodes})
  assert.equal(out.maps.normal?.width,sides.N)
})

test('a hidden skin map above 4096 pixels is left out',async()=>{
  const wide=width=>({'Mask.uasset':textureAsset({name:'Mask',width,height:1,stored:new Uint8Array(4*width)})})
  assert.equal((await clothingOf({textures:wide(4096)})).bodyMask.width,4096)
  const out=await clothingOf({textures:wide(4097)})
  assert.equal(out.bodyMask,null)
  assert.ok(reasons(out).includes('The hidden skin map is above 4096 pixels.'))
})

test('an encoder error on the ORM map costs that map only',async()=>{
  const out=await clothingOf({},{encode:image=>{
    if(image.width===sides.ORM)throw Error('The encoder gave up.')
    return pixelsOf(image)
  }})
  assert.equal(out.maps.orm,null)
  assert.ok(out.maps.baseColor&&out.maps.normal)
  assert.ok(out.report.some(r=>r.part==='outfit ORM map'&&r.reason==='The encoder gave up.'))
})

test('a hidden skin map which was not read is told',async()=>{
  const holder=BodyHiddenFaceMapTexture=>asset({exports:[
    {cls:'MetaHumanWardrobeItem',name:'WI_Shirt',props:{PrincipalAsset:soft(at('OA'))}},
    {cls:'MetaHumanOutfitEditorPipeline',name:'Pipeline',props:{BodyHiddenFaceMapTexture}}]})
  for(const value of [unreadable,struct('HiddenFaces',{Texture:unreadable})]){
    const out=await clothingOf({files:{'WI_Shirt.uasset':holder(value)}})
    assert.equal(out.bodyMask,null)
    assert.ok(reasons(out).includes('The hidden skin map was not read.'))
  }
})

test('only a linear texture of three channels stands for the ORM map',async()=>{
  // One output fails: with more, the rows would be cut.
  const Metallic=input(6,'ScalarMaterialInput')
  for(const ORM of [map('ORM',sides.ORM,()=>[30,60,90,255]),
    map('ORM',sides.ORM,()=>[7],{format:'TSF_G8',props:{SRGB:bool(false)}})]){
    const out=await clothingOf({named:true,textures:{'ORM.uasset':ORM},nodes:[node('Fresnel','F',{})],
      connected:{...outputs,Metallic}})
    assert.equal(firstPixel(out.maps.orm)[2],0)
    assert.ok(reasons(out).includes('The texture named for the ORM map is not an ORM map.'))
  }
})

test('a 16 bit colour texture holds linear values',async()=>{
  const without={...outputs}
  delete without.BaseColor
  // Half of the range in every channel.
  const D=map('D',sides.D,()=>[0,128,0,128,0,128,255,255],{format:'TSF_RGBA16'})
  const out=await clothingOf({connected:without,named:true,textures:{'D.uasset':D}})
  assert.deepEqual(firstPixel(out.maps.baseColor),[188,188,188])
})

test('the green of the normal map is turned once and no other pixel changes',async()=>{
  const N=map('N',sides.N,p=>[10+p,40+p,70+p,255],{settings:'TC_Normalmap',props:{SRGB:bool(false)}})
  const {maps}=await clothingOf({textures:{'N.uasset':N}})
  const whole=(side,pixel)=>Array.from({length:side*side},(_,p)=>pixel(p)).flat()
  assert.deepEqual([...maps.normal.bytes],whole(sides.N,p=>[70+p,215-p,10+p,255]))
  assert.deepEqual([...maps.baseColor.bytes],whole(sides.D,p=>[100,0,p%2*200,255]))
})

test('several textures which claim one map leave it out',async()=>{
  const without={...outputs}
  delete without.BaseColor
  const out=await clothingOf({connected:without,named:true,nodes:[texture('S3','Albedo','ORM')]})
  grey(out)
  assert.ok(reasons(out).includes('Several textures claim this map.'))
})

test('eight materials in a chain are read, nine are not',async()=>{
  // MI, so many instances between, and M.
  const chain=between=>{
    const files={}
    for(let i=1;i<=between;i++)files['P'+i+'.uasset']=one('MaterialInstanceConstant','P'+i,
      {Parent:object(at(i<between?'P'+(i+1):'M'))})
    return clothingOf({files,instance:{Parent:object(at('P1'))}})
  }
  const read=await chain(6)
  assert.deepEqual(firstPixel(read.maps.baseColor),[100,0,0])
  assert.equal(read.report.length,1)
  const long=await chain(7)
  grey(long)
  assert.ok(reasons(long).includes('The material parents form a loop or are too deep.'))
})

test('a RangeError from the decompressor for one map is a row',async()=>{
  // As from a decoder which reads beyond the end of a damaged block.
  const out=await clothingOf({},{decompress:failing(packedSize('N'),
    ()=>new RangeError('Offset is outside the bounds of the DataView'))})
  assert.equal(out.maps.normal,null)
  assert.ok(out.maps.baseColor&&out.maps.orm)
  assert.ok(reasons(out).some(r=>/Offset is outside/.test(r)))
})

test('lack of memory on a referenced file is not reported as damage',async()=>{
  const pkg=character(outfitFiles())
  const [out]=await readPackaged({...pkg,read:entry=>{
    if(entry==='ORM.uasset')throw new RangeError('Array buffer allocation failed')
    return pkg.read(entry)
  }})
  assert.equal(out.reason,'Not enough memory to read this item.')
})

test('both records of the names are read, and a count which does not fit is refused',async()=>{
  const names=options=>({meshBytes:garmentDescription(garmentMesh(),options)})
  for(const options of [{},{counted:true}])await clothingOf(names(options))
  for(const options of [{written:2**30},{counted:true,stored:2**30},{counted:true,stored:2}])
    await refused(names(options),/attribute count|truncated|bytes are left|string|attribute/)
  const whole=garmentDescription(garmentMesh(),{counted:true})
  for(let size=1;size<whole.length;size+=7)await refused({meshBytes:whole.subarray(0,size)},/Unsupported/)
})
