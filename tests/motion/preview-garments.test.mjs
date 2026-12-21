import test from 'node:test'
import assert from 'node:assert/strict'
import {applyKnifePleats} from '../../src/clothing/pleated-skirt.js'
import {createGarment} from '../../src/clothing/wardrobe.js'
import {solveKey} from '../../src/clothing/solve-cache.js'
import {solveDrape,fitKey} from '../../src/clothing/drape.js'
import {encode,decodeMotion,solveGarments} from '../../src/clothing/nedo.js'
import {previewBodyKey,patternBaseKey} from '../../src/motion/preview-store.js'
import {previewOutfit} from '../../src/motion/preview-input.js'
import {HEAD} from '../../src/head/archive.js'
import {motionOutfit,usesPortrait} from '../../src/motion/preview-outfit.js'

function example(){
  const skirt=applyKnifePleats(createGarment('skirt'))
  skirt.pattern.pleats={count:16,depth:23,press:50,stitch:30,hem:2}
  return {body:{engine:'epic',anchor:new Float32Array(9)},model:{head:{},positions:new Float32Array(9)},
    items:[skirt,createGarment('sweater'),createGarment('ribbon')],state:{dynamics:{legs:40}},
    template:'standard',bodyVersion:'build'}
}

test('standing garment identity excludes live materials, selection and ignored pleated skirt drapes',async()=>{
  const input=example(),key=await previewBodyKey(input,[])
  const next=structuredClone(input)
  next.items[0].drape={key:'still'}
  next.items[1].name='Winter'
  next.items[1].region='cuffs'
  next.items[1].regions.cuffs.material.color='#112233'
  next.items[2].regions.tails.material.roughness=.23
  assert.equal(await previewBodyKey(next,[]),key)
  for(const template of ['Take','Sitting'])
    assert.notDeepEqual(motionOutfit(next.items,template),motionOutfit(input.items,template))
  next.items[2].regions.tails.material.opacity=.14
  assert.notEqual(await previewBodyKey(next,[]),key,'ribbon opacity bakes occlusion')
  const veil=createGarment('sunveil'),other=structuredClone(veil)
  other.regions.veil.material.color='#123456'
  assert.notDeepEqual(motionOutfit([veil]),motionOutfit([other]))
})

test('reloading before the automatic sweater fit finishes preserves the standing loop',async()=>{
  const input=example()
  const state={look:{},wardrobe:{items:input.items}}
  const top=input.items[1],pose=[0,0,0,1]
  const preview={key:'fit',rotations:pose,offsets:'derived'}
  const fit={id:top.id,key:preview.key,pose,preview}
  const read=fits=>structuredClone({...input,...previewOutfit(state,fits)})
  const key=await previewBodyKey(read(),[])
  assert.deepEqual(read([fit]).items[1].drape,preview)
  assert.equal(await previewBodyKey(read([fit]),[]),key)
  assert.equal(await patternBaseKey(read([fit]),[]),await patternBaseKey(read(),[]))
  top.drape={key:'manual',rotations:pose,offsets:'pinned'}
  assert.notEqual(await previewBodyKey(read([fit]),[]),key)
  assert.equal(await previewBodyKey(read([fit]),[]),await previewBodyKey(read(),[]))
  top.drape.offsets='changed'
  assert.notEqual(await previewBodyKey(read(),[]),key)
})

test('a pattern fabric edit reuses attachments and sweater but keeps a distinct final bake',async()=>{
  const input=example(),original=structuredClone(input)
  const base=await patternBaseKey(input,[]),full=await previewBodyKey(input,[])
  assert.deepEqual(input,original)
  for(const mutate of [
    a=>a.items[0].regions.whole.physical.bend++,a=>a.items[0].pattern.pleats.press++,
    a=>a.items[0].pattern.pleats.stitch++,a=>a.items[0].pattern.pleats.hem++
  ]){
    const next=structuredClone(input)
    mutate(next)
    assert.equal(await patternBaseKey(next,[]),base)
    assert.notEqual(await previewBodyKey(next,[]),full)
  }
  for(const mutate of [
    a=>a.items[0].pattern.pleats.depth++,a=>a.items[0].pattern.panels[0].points[0].pin=false,
    a=>a.items[0].regions.whole.physical.thickness++,a=>a.items[0].regions.whole.contact.depth++,
    a=>a.items[0].regions.whole.fit.length++,a=>a.items[1].regions.bodice.physical.weight++,
    a=>a.items[1].drape={key:'changed'},a=>a.items.reverse(),a=>a.model.positions[5]=.03,
    a=>a.bodyVersion='next',a=>a.state.dynamics.legs++
  ]){
    const next=structuredClone(input)
    mutate(next)
    assert.notEqual(await patternBaseKey(next,[]),base,String(mutate))
  }
  assert.notEqual(await patternBaseKey(input,[2]),base)
  assert.equal(await patternBaseKey({...input,items:[]},[]),undefined)
})

test('native cache identity includes exact input, backend and solver build',async()=>{
  const packet='{"body":"xyz","motion":"abc"}'
  const key=await solveKey('cpu','v1',packet)
  assert.equal(await solveKey('cpu','v1',packet),key)
  assert.notEqual(await solveKey('cpu','v2',packet),key)
  assert.notEqual(await solveKey('metal','v1',packet),key)
  assert.notEqual(await solveKey('cpu','v1',packet.replace('xyz','xyZ')),key)
  assert.equal(await solveKey('cpu',undefined,packet),undefined)
  const data=Float32Array.of(0,.125,.25,-.2,5)
  assert.deepEqual(decodeMotion(encode(data.subarray(1,4))),data.slice(1,4))
})

test('manual rebuild reaches both services and rejects malformed native results',async t=>{
  const calls=[]
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    calls.push([url,options.headers['Cache-Control']])
    return Response.json({positions:[],result:encode(Float32Array.of(0,0,NaN)),stats:{backend:'metal'}})
  })
  await assert.rejects(solveDrape({positions:[0,0,0]},undefined,undefined,true),/Invalid garment/)
  await assert.rejects(solveGarments({input:{count:1,fabric:[1,1,1,1]}},undefined,undefined,true),/Invalid NeDO/)
  assert.deepEqual(calls,[['/api/clothing/bake','no-cache'],['/api/clothing/nedo/garment','no-cache']])
})

test('changing a sewn drape invalidates the result while keeping the raw attachment cache',async()=>{
  const input=example()
  input.items=[createGarment('dress')]
  const base=await patternBaseKey(input,[]),key=await previewBodyKey(input,[])
  input.items[0].drape={key:'manual',offsets:'A'}
  assert.equal(await patternBaseKey(input,[]),base)
  assert.notEqual(await previewBodyKey(input,[]),key)
})

test('standing pattern initialization checks the saved cut, pose and size and settles missing fits privately',async t=>{
  const {patternReference}=await import('../../src/motion/preview-cloth.js')
  const {meshPattern,normalizePattern}=await import('../../src/clothing/pattern.js')
  const {cutKey,drapeKey,packDrape}=await import('../../src/clothing/drape.js')
  const item=createGarment('custom'),pattern=meshPattern(item.pattern)
  const anchor=Float32Array.of(0,1,0,.2,1,0,0,1.2,0)
  const model={positions:anchor,restPositions:anchor,rotations:Float32Array.of(0,0,0,1)}
  const body={anchor,triangles:[0,1,2]}
  const base=pattern.positions,rotations=model.rotations
  const key=drapeKey(cutKey(anchor,pattern),item,normalizePattern(item.pattern,item.type,true))
  const saved=packDrape({key,base,rotations},Array.from(base,v=>v+.002))
  let calls=0
  t.mock.method(globalThis,'fetch',async(url,{body})=>{
    const data=JSON.parse(body)
    assert.equal(data.count,1)
    calls++
    return Response.json({result:data.positions,stats:{backend:'cpu'}})
  })
  const fit=()=>patternReference({body,model,items:[item]},{pattern,item})
  item.drape=saved
  assert.ok(Math.abs((await fit())[0]-base[0]-.002)<1e-6)
  assert.equal(calls,0)
  for(const record of [undefined,{...saved,key:'stale'},{...saved,rotations:[1,0,0,0]},{...saved,offsets:''}]){
    item.drape=record
    assert.deepEqual(await fit(),base)
    assert.equal(item.drape,record)
  }
  assert.equal(calls,4)
})

test('portrait edits invalidate imported mask fits and Dynamic motion while preserving torso-only reuse',async()=>{
  const input=example(),{body,model}=input
  body.anchor=new Float32Array(3*(HEAD+1))
  body.anchor[1]=1.6
  model.restPositions=body.anchor.slice()
  const mask=createGarment('projectGarment',{geometry:{version:1,parts:[
    {region:'mask',positions:[0,1600,50,10,1600,50,0,1610,50],indices:[0,1,2]}
  ]}})
  const keys=async item=>{
    const items=[item]
    return [
      fitKey(model.restPositions,body,item),
      fitKey(model.restPositions,body,{type:usesPortrait(items)?'custom':'body'}),
      await previewBodyKey({...input,items},[])
    ]
  }
  const shirt=input.items[1],before=await keys(mask),other=await keys(shirt)
  model.restPositions[2]+=.02
  const after=await keys(mask)
  for(const [i,key] of before.entries())assert.notEqual(after[i],key)
  assert.deepEqual(await keys(shirt),other)
})
