import assert from 'node:assert/strict'
import test from 'node:test'
import {Group,OrthographicCamera,Vector3} from 'three'
import {browFit,lowerFit,encodeSites} from '../../scripts/fit/facial-hair/sampling/fit.mjs'
import {measure,projector,sourcePixel} from '../../scripts/fit/facial-hair/sampling/project.mjs'
import {decodeBeardSites} from '../../src/portrait/beard-sites.js'
import {normalizeGroomPhoto,samplePhoto} from '../../src/portrait/photo-field.js'
import {activeFacialRoots} from '../../src/portrait/facial-roots.js'
import {fidelityDefaults} from '../../src/portrait/fidelity-settings.js'
import {attachments} from '../../src/portrait/attachment.js'
import {browStyle,createBrows} from '../../src/portrait/brows.js'
import {encodeLengths,decodeLengths,strandLengths} from '../../src/portrait/strand-lengths.js'
import {bindGroom,groomForSurface,groomMismatch,groomTopology} from '../../src/portrait/fiber-recipe.js'
import {readFidelity} from '../../src/portrait/fidelity-file.js'
import {multiplier,checkLengths} from '../../scripts/fit/facial-hair/sampling/length.mjs'

const field={width:2,height:2,density:[0,255,255,0],confidence:[0,255,255,255]}

test('confidence is premultiplied and distinguishes bare skin from a withheld observation',()=>{
  assert.equal(measure(field,0,0),undefined)
  assert.deepEqual(measure(field,1,1),{amount:0,confidence:1})
  assert.deepEqual(measure(field,.5,0),{amount:1,confidence:.5})
  assert.deepEqual(measure(field,.5,.5),{amount:2/3,confidence:.75})
  assert.equal(measure(field,-.1,.6),undefined)
  const full={...field,density:Array(4).fill(255),confidence:Array(4).fill(255)}
  for(let i=0;i<100;i++){
    const {amount,confidence}=measure(full,i/100,(i*31%100)/100)
    assert.ok(amount<=1&&confidence<=1&&amount>.99999&&confidence>.99999)
  }
})

test('projection inverts the calibrated crop, obeys pixel centres and rejects a hidden or flipped follicle',()=>{
  const rect=[-.25,0,1.5,1]
  assert.deepEqual(sourcePixel(.25,.75,rect,300,200),[99.5,149.5])
  const camera=new OrthographicCamera(-1,1,1,-1,.1,10)
  camera.position.z=2
  const positions=[-1,-1,0,1,-1,0,0,1,0,-1,-1,.1,1,-1,.1,0,1,.1]
  const mesh={positions,index:[0,1,2,3,4,5]},view={width:100,height:100,camera}
  const read=projector(mesh,view,{accepted:true,referenceRect:rect})
  assert.equal(read({j:0,k:3,l:6,u:.25,v:.5},field),undefined)
  assert.equal(read({j:9,k:15,l:12,u:.5,v:.25},field),undefined)
  const hit=read({j:9,k:12,l:15,u:.25,v:.5},field)
  assert.deepEqual([hit.x,hit.y],[.5,.5])
  assert.equal(hit.amount,2/3)
  assert.throws(()=>projector(mesh,view,{accepted:false,referenceRect:rect}),/accepted/)
  assert.throws(()=>projector(mesh,view),/accepted/)
  assert.throws(()=>projector(mesh,view,{accepted:'true',referenceRect:rect}),/accepted/)
  assert.throws(()=>projector(mesh,view,{accepted:true,referenceRect:[0,0,-1,1]}),/accepted/)
})

test('brow locks preserve measured direction, do not mirror the other brow, and respect certainty',()=>{
  const look={faceFidelity:true,faceGroomPhoto:{locks:[[0,86,30,-40,1,0],[2560,130,-60,45,1,2560]]}}
  const candidates=[0,1,2,2560].map(id=>({root:{id},t:.35,y:0,side:id<2560?-1:1}))
  const obs=new Map([[0,{amount:0,confidence:1}],[1,{amount:1,confidence:1}],[2,{amount:0,confidence:0}]])
  const locks=browFit(look,candidates,obs)
  assert.deepEqual(locks,[[0,0,30,-40,1,0],[1,200,0,0,1,1],[2560,130,-60,45,1,2560]])
  const fitted={...look,faceGroomPhoto:normalizeGroomPhoto({locks})}
  assert.equal(samplePhoto(fitted,'brow',-1,.35,0,0).density,0)
  assert.equal(samplePhoto(fitted,'brow',1,.35,0,2560).density,1.3)
  assert.equal(look.faceGroomPhoto.locks[0][1],86)
})

const anchor=new Float32Array([0,1.5,0,.01,1.5,0,0,1.51,0])
function stock(layer){
  return Array.from({length:400},(_,i)=>({
    id:i*2,j:0,k:3,l:6,u:.3,v:.4,rank:((i%100)+.5)/50,
    position:new Vector3(.003,1.504,0),field:{layer,cover:1,zones:[0,0,0],patch:0,side:1,
      cheek:0,depth:0,sweep:.1,lift:.2,lay:0}
  }))
}

for(const layer of ['beard','mustache'])test(layer+' samples registered sparse and dense regions and preserves unseen seeds',()=>{
  const candidates=stock(layer)
  const look={...fidelityDefaults,faceFidelity:true,beardDensity:40,beardMustacheDensity:40,beardChin:100}
  const obs=new Map(candidates.slice(0,300).map((c,i)=>[c.id,{amount:[0,.25,.85][Math.floor(i/100)],confidence:1}]))
  const {controls,grid,sites}=lowerFit(look,layer,candidates,obs)
  assert.deepEqual(lowerFit(look,layer,[...candidates].reverse(),obs).sites,sites)
  const faceGroomPhoto=normalizeGroomPhoto({[layer]:grid,[layer+'Sites']:sites})
  assert.ok(faceGroomPhoto)
  const sample=input=>activeFacialRoots(anchor,candidates,input,layer).roots.map(r=>r.id)
  const actual=sample({...look,...controls,faceGroomPhoto})
  const counts=[0,0,0,0]
  for(const id of actual)counts[Math.floor(id/200)]++
  assert.deepEqual(counts,[0,25,85,20])
  assert.deepEqual(actual.filter(id=>id>=600),sample(look).filter(id=>id>=600))
  assert.deepEqual(sample(look),sample({...look,faceGroomPhoto:null}))
  const zero=lowerFit(look,layer,candidates,new Map(candidates.map(c=>[c.id,{amount:0,confidence:1}])))
  assert.equal(zero.sites,undefined)
  assert.equal(sample({...look,...zero.controls,faceGroomPhoto:{[layer]:zero.grid}}).length,0)
})

test('site encoding is sorted, bounded and refuses duplicate or cross-layer IDs',()=>{
  const encoded=encodeSites([[42,2,1],[8,1,.5]])
  const sites=decodeBeardSites(encoded).sites
  assert.deepEqual([...sites.keys()],[8,42])
  assert.deepEqual(sites.get(42),{density:2,variation:1})
  assert.throws(()=>encodeSites([[2,1],[2,.5]]),/duplicate/)
  assert.throws(()=>encodeSites([[3,1]]),/Invalid/)
})

test('a previous zero grid cannot permanently block a newly supported brow tail',()=>{
  const previous=Array.from({length:25*3*3},(_,i)=>i%3===1?24:0)
  const look={faceFidelity:true,browDensity:80,faceGroomPhoto:{brow:[previous,null]}}
  const c={root:{id:2222},coverage:.68,rank:.2,t:.95,y:0,side:-1}
  assert.equal(samplePhoto(look,'brow',c.side,c.t,c.y).density,0)
  const locks=browFit(look,[c],new Map([[2222,{amount:.85,confidence:1}]]))
  const neutral=previous.map((n,i)=>i%3?n:100)
  const fitted={...look,faceGroomPhoto:normalizeGroomPhoto({locks,brow:[neutral,null]})}
  const reading=samplePhoto(fitted,'brow',c.side,c.t,c.y,c.root.id)
  assert.equal(reading.density,1.7)
  assert.equal(reading.confidence,.24)
  assert.ok(c.rank<.5*c.coverage*.8*reading.density)
})

test('extending a cheek field retains the original jaw edge at every unsupported root',()=>{
  const candidates=stock('beard'),look={...fidelityDefaults,faceFidelity:true,beardDensity:70,beardChin:100}
  const legacy=candidates.slice(0,300).map(c=>({...c,field:{...c.field,cover:.53}}))
  const {controls,grid,sites}=lowerFit(look,'beard',candidates,new Map(),new Map(legacy.map(r=>[r.id,r])))
  const faceGroomPhoto=normalizeGroomPhoto({beard:grid,beardSites:sites})
  const ids=(input,list)=>activeFacialRoots(anchor,list,input,'beard').roots.map(r=>r.id)
  assert.deepEqual(ids({...look,...controls,faceGroomPhoto},candidates),ids(look,legacy))
})

test('measured density changes only the shaft, fading continuously to identity across confidence',()=>{
  assert.equal(multiplier(null,1.8),1)
  assert.equal(multiplier({amount:1,confidence:1},1.8),1.8)
  assert.ok(Math.abs(multiplier({amount:.25,confidence:1},1.8)-.45)<1e-12)
  assert.equal(multiplier({amount:.25,confidence:.5},1.8),.725)
  for(const amount of [0,.1,.5,.7,1]){
    let previous=1
    for(let i=0;i<=255;i++){
      const confidence=i/255,actual=multiplier({amount,confidence},1.8)
      assert.ok(Math.abs(actual-previous)<=1/255+1e-12)
      assert.ok(Math.abs(actual-(1-confidence+1.8*amount*confidence))<1e-12)
      previous=actual
    }
  }
  assert.throws(()=>multiplier({amount:1.1,confidence:1},1.8))
})

test('bounded strand fields are opt-in, copied and topology-specific even on legacy rebuilds',()=>{
  const locks=[[2,100,0,0,1,2],[3,100,0,0,1,3]]
  const field=encodeLengths('brow',[[3,1.8],[2,.25]])
  const input={locks,lengths:{brow:field}}
  const photo=readFidelity({faceFidelity:true,faceGroomPhoto:input}).faceGroomPhoto
  assert.deepEqual(photo,input)
  assert.notEqual(photo.lengths.brow.data,field.data)
  const levels=decodeLengths('brow',photo.lengths.brow)
  assert.ok(Math.abs(levels.scales.get(3)-1.8)<.00002)
  assert.equal(levels,decodeLengths('brow',photo.lengths.brow))
  assert.equal(strandLengths({faceFidelity:false,faceGroomPhoto:photo},'brow'),undefined)
  assert.equal(decodeLengths('beard',field),null)
  assert.equal(decodeLengths('brow',{version:1,data:['AAAA']}),null)
  assert.equal(decodeLengths('brow',{version:1,data:['AAAAAAAA']}),null)
  assert.equal(normalizeGroomPhoto({lengths:{brow:field}}),null)
  assert.equal(normalizeGroomPhoto({locks,lengths:{brow:{...field,version:2}}}),null)
  for(const row of [[[1,0]],[[1,1],[1,.8]],[[5120,1]],[[1,NaN]],[[1,2.01]]])
    assert.throws(()=>encodeLengths('brow',row))
  const body={triangles:new Uint16Array([0,1,2])}
  const look={faceFidelity:true,faceGroomPhoto:photo}
  assert.ok(groomMismatch(look,body))
  look.fiberRecipe={version:1,topology:groomTopology(body)}
  assert.equal(groomMismatch(look,body),'')
  assert.ok(groomMismatch(look,{triangles:new Uint16Array([0,2,1])}))
  assert.deepEqual(normalizeGroomPhoto({locks}),{locks})
})

test('beard length payload keeps every rank, seed, target diameter and hidden root unchanged',()=>{
  const candidates=stock('beard')
  const options={...fidelityDefaults,faceFidelity:true,beardLengthMm:1.1,beardDensity:30}
  const obs=new Map(candidates.map(c=>[c.id,{amount:.6,confidence:1}]))
  const {controls,grid,sites}=lowerFit(options,'beard',candidates,obs)
  const base={beard:grid,beardSites:sites}
  const evaluate=photo=>activeFacialRoots(anchor,candidates,
    {...options,...controls,faceGroomPhoto:normalizeGroomPhoto(photo)},'beard').roots
  const before=evaluate(base),id=before[0].id
  const lengths={beard:encodeLengths('beard',[[id,1.8]])}
  const after=evaluate({...base,lengths})
  assert.deepEqual(after.map(r=>[r.id,r.seed,r.diameter]),before.map(r=>[r.id,r.seed,r.diameter]))
  assert.ok(Math.abs(after[0].reach/before[0].reach-1.8)<.00002)
  assert.deepEqual(after.slice(1),before.slice(1))
  assert.deepEqual(evaluate(base),before)
})

test('switching an individual brow length on and off refreshes only its traced curve',()=>{
  const xyz=[],triangles=[]
  for(let y=0;y<=12;y++)for(let x=0;x<=32;x++){
    const i=xyz.length/3
    xyz.push((x-16)*.005,1.6+y*.005,.1)
    if(x&&y)triangles.push(i-34,i-33,i,i-34,i,i-1)
  }
  const points=new Float32Array(xyz),group=new Group()
  createBrows(group)
  group.add(Object.assign(new Group(),{name:'Hair'}))
  const attach=attachments({anchor:points,triangles:new Uint16Array(triangles)},group)
  const sample=faceGroomPhoto=>{
    const style=browStyle({faceFidelity:true,browDensity:20,faceGroomPhoto},.5,{})
    attach({anchor:points,scale:1},style,undefined,points)
    const fibers=group.getObjectByName('Fitted brow fibers').userData.faceFibers
    const stride=3*(fibers.segments+1)
    return new Map(fibers.roots.map((r,i)=>[r.id,fibers.points.slice(i*stride,(i+1)*stride)]))
  }
  const id=sample().keys().next().value,photo={locks:[[id,100,0,0,1,id]]}
  const base=sample(photo)
  const active=sample({...photo,lengths:{brow:encodeLengths('brow',[[id,1.6]])}})
  assert.deepEqual([...active.keys()],[...base.keys()])
  assert.deepEqual(active.get(id).slice(0,3),base.get(id).slice(0,3))
  assert.notDeepEqual(active.get(id),base.get(id))
  for(const [k,v] of base)if(k!==id)assert.deepEqual(active.get(k),v)
  assert.deepEqual(sample(photo),base)
})

test('final arc checks reject roster changes and misplaced confidence, keeping the separate mustache',()=>{
  const settings={mode:'density',factor:1.8,mustache:false}
  const row={id:1,active:true,previousActive:true,sample:1,observedConfidence:1,previousLengthMm:5,lengthMm:9}
  const stats=checkLengths({brow:[row],mustache:[{...row,lengthMm:5}]},settings)
  assert.equal(stats.brow.bins[4].afterMm,9)
  assert.equal(stats.mustache.retained,1)
  assert.throws(()=>checkLengths({brow:[{...row,previousActive:false}]},settings),/roster/)
  assert.throws(()=>checkLengths({beard:[{...row,observedConfidence:0}]},settings),/arc/)
})

test('replacing beard stock removes its stale length samples while retaining other regions',async()=>{
  const {beardPatch}=await import('../../src/portrait/beard-fit.js')
  const {selectedHair}=await import('../../src/app/auto-align/lower-hair-fit.js')
  const base={...fidelityDefaults,faceFidelity:true,beardDensity:60,beardChin:100,beardMustacheDensity:50}
  const beard=lowerFit(base,'beard',stock('beard'),new Map())
  const mustache=lowerFit(base,'mustache',stock('mustache'),new Map())
  const photo={beard:beard.grid,mustache:mustache.grid,beardSites:beard.sites,mustacheSites:mustache.sites,
    locks:[[1,100,0,0,1,1]],lengths:{brow:encodeLengths('brow',[[1,1.8]]),beard:encodeLengths('beard',[[2,1.2]])}}
  const body={triangles:new Uint16Array([0,1,2])}
  const look={...base,faceGroomPhoto:photo,fiberRecipe:{version:1,topology:groomTopology(body)}}
  const raw={...base,faceGroomPhoto:{beard:beard.grid,mustache:mustache.grid}}
  const output=beardPatch(look,raw,body).faceGroomPhoto
  const partial=selectedHair({look},{beard:{state:{look:raw}}},new Set(['beard'])).look.faceGroomPhoto
  for(const next of [output,partial]){
    assert.deepEqual(next.lengths,{brow:photo.lengths.brow})
    assert.equal(next.beardSites,undefined)
    assert.ok(normalizeGroomPhoto(next))
  }
  assert.ok(photo.lengths.beard)
  assert.ok(photo.beardSites)
  const imported=beardPatch(base,look,body).faceGroomPhoto
  assert.deepEqual(imported.lengths,{beard:photo.lengths.beard})
  assert.notEqual(imported.lengths.beard.data,photo.lengths.beard.data)
})

test('a length pass may clear a contact but cannot introduce one on another root',async()=>{
  const {checkContacts}=await import('../../scripts/fit/facial-hair/sampling/length.mjs')
  const before={piercing:{brow:[2]},lid:{ids:[1]},lip:{ids:[]},lowerLip:{ids:[]}}
  const after={...before,piercing:{brow:[]},lid:{ids:[]}}
  assert.doesNotThrow(()=>checkContacts(before,after))
  assert.throws(()=>checkContacts(before,{...after,piercing:{brow:[3]}}),/shaft/)
  assert.throws(()=>checkContacts(before,{...after,lid:{ids:[4]}}),/lid/)
  assert.throws(()=>checkContacts(before,{...after,lowerLip:{ids:[10]}}),/lowerLip/)
})

test('rebind leaves foreign ID tables paused until an explicit spatial-only rebind',()=>{
  const source={triangles:new Uint16Array([0,1,2,1,3,2])}
  const reordered={triangles:new Uint16Array([1,3,2,0,1,2])}
  const grid=n=>[Array(3*n).fill(0),Array(3*n).fill(0)]
  const spatial={brow:grid(75),beard:grid(169),mustache:grid(55),locks:[[1,80,12,54,1,1]]}
  const sites=encodeSites([[2,1]])
  const lengths={brow:encodeLengths('brow',[[1,1.25]])}
  const stroke={region:'beard',tool:'length',points:[[.012,1.55,.085]]}
  for(const extra of [{beardSites:sites},{mustacheSites:sites},{lengths},
    {lengths,beardSites:sites,mustacheSites:sites}]){
    const look={faceFidelity:true,fiberSeed:44,faceGroom:[stroke],faceGroomPhoto:{...spatial,...extra},
      fiberRecipe:{version:1,topology:groomTopology(source)}}
    const original=structuredClone(look),previousPhoto=look.faceGroomPhoto
    bindGroom(look,source,{discardStaleSites:true})
    assert.deepEqual(look,original)
    assert.match(groomMismatch(look,reordered),/removes per-strand/)
    bindGroom(look,reordered)
    assert.deepEqual(look,original)
    assert.equal(groomForSurface(look,reordered).faceGroomPhoto,undefined)
    bindGroom(look,reordered,{discardStaleSites:true})
    assert.equal(groomMismatch(look,reordered),'')
    assert.deepEqual(previousPhoto,original.faceGroomPhoto)
    assert.deepEqual(look.faceGroomPhoto,spatial)
    assert.deepEqual(look.faceGroom,[stroke])
    assert.equal(look.fiberSeed,44)
    assert.deepEqual(normalizeGroomPhoto(look.faceGroomPhoto),spatial)
  }
  const loose={faceFidelity:true,faceGroomPhoto:{...spatial,lengths}}
  bindGroom(loose,source)
  assert.ok(groomMismatch(loose,source))
  assert.equal(loose.fiberRecipe,undefined)
  bindGroom(loose,source,{discardStaleSites:true})
  assert.deepEqual(loose.faceGroomPhoto,spatial)
})

test('Petite spatial-only transfers keep the current recipe whichever side carries exact IDs',async()=>{
  const {mergedGroomRecipe}=await import('../../src/portrait/fiber-recipe.js')
  const old={version:1,topology:'welded-48004-a981589c'}
  const current={version:1,topology:'welded-48004-5fb2645c'}
  const spatial={fiberRecipe:old,faceGroomPhoto:{locks:[[1,80,12,54,1,1]]}}
  const lower={fiberRecipe:current,faceGroomPhoto:{beardSites:encodeSites([[2,1]])}}
  const brow={fiberRecipe:current,faceGroomPhoto:{...spatial.faceGroomPhoto,lengths:{brow:encodeLengths('brow',[[1,1.2]])}}}
  assert.deepEqual(mergedGroomRecipe([spatial,lower],current.topology),current)
  assert.deepEqual(mergedGroomRecipe([brow,spatial],current.topology),current)
  for(const exact of [lower,brow]){
    const wrong={...exact,fiberRecipe:old}
    assert.throws(()=>mergedGroomRecipe([spatial,wrong],current.topology),/strand IDs/)
    assert.throws(()=>mergedGroomRecipe([wrong,spatial],current.topology),/strand IDs/)
  }
})
