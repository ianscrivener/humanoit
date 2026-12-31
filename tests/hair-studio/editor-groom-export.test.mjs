import test from 'node:test'
import assert from 'node:assert/strict'
import {Color} from 'three'
import {N,stride,guides,settings,children} from '../../src/hair-studio/curves.js'
import {encodeAsset,decodeAsset} from '../../src/hair-studio/import.js'
import {bake,editorGroomData} from '../../src/hair-studio/bake.js'
import {detailedRenderStations,validateEditorGroomIdentity} from '../../src/hair-studio/groom-export.js'
import {exportGroomAlembic} from '../../src/hair-studio/alembicExport.ts'

// Entirely synthetic paths in portrait-local coordinates, fitted source
// correspondences, repeated follicle IDs and signed lock IDs.
function fixture(n=4,m=8,render=m){
  const src=new Float32Array(n*stride),fibers=new Float32Array(m*stride)
  const links=new Uint16Array(m),follicleIds=new Uint32Array(m)
  const guideLockId=Int32Array.from({length:n},(_,i)=>[3,11,-1][i%3]),renderLockId=new Int32Array(m)
  for(let g=0;g<n;g++)for(let j=0;j<N;j++){
    const i=g*stride+3*j,t=j/(N-1)
    src.set([.03*Math.cos(g),1.72-.18*t,.01*Math.sin(g)+.06*Math.sin(t*7)],i)
  }
  for(let i=0;i<m;i++){
    const g=links[i]=i%n;follicleIds[i]=Math.floor(i/2)+111;renderLockId[i]=guideLockId[g]
    fibers.set(src.subarray(g*stride,(g+1)*stride),i*stride)
    for(let j=0;j<N;j++)fibers[i*stride+3*j]+=.0002*(i%11)
  }
  let asset={strandOnly:true,src,fibers,links,follicleIds,guideLockId,renderLockId}
  if(n===guides&&m===20000)asset=decodeAsset(new Uint8Array(encodeAsset(asset)))
  const base={...asset,cut:'custom'},styled={out:asset.src.slice()}
  const groom={...settings('waves'),cut:'custom',density:render,strandDetail:true,clump:0,frizz:0}
  const fitted=children(base,styled,groom,render)
  return {studio:{base,styled,asset,view:{fibers:fitted}},groom,tint:new Color('#654321')}
}

// Independent readback of the actual written Ogawa group and property
// pointers. Leaf samples contain a 16-byte content key before their bytes.
function readCurves(bytes){
  const b=Buffer.from(bytes),u64=i=>b.readBigUInt64LE(i),flag=1n<<63n
  assert.equal(b.subarray(0,5).toString(),'Ogawa')
  const group=address=>{assert.ok(!(address&flag));const a=Number(address),n=Number(u64(a));return Array.from({length:n},(_,i)=>u64(a+8+8*i))}
  const data=address=>{assert.ok(address&flag);const a=Number(address&~flag),n=Number(u64(a));return b.subarray(a+8,a+8+n)}
  const props=address=>{
    const entries=group(address),h=data(entries.at(-1));let cursor=0
    return new Map(entries.slice(0,-1).map(pointer=>{
      const flags=h.readUInt32LE(cursor);cursor+=4
      if((flags&0xfffff)!==0)cursor++
      const n=h[cursor++],name=h.subarray(cursor,cursor+n).toString();cursor+=n
      if((flags>>>20&255)===255)cursor+=1+h[cursor]
      return [name,pointer]
    }))
  }
  const sample=address=>data(group(address)[0]).subarray(16)
  const geom=object=>{
    const schema=props(group(object)[0]).get('.geom'),fields=props(schema),arb=props(fields.get('.arbGeomParams'))
    return {field:name=>sample(fields.get(name)),attr:name=>sample(arb.get(name)),has:name=>arb.has(name)}
  }
  const archive=group(u64(8)),top=group(archive[2]),groom=group(top[1])
  return {guide:geom(groom[1]),render:geom(groom[2])}
}
const ints=b=>Array.from({length:b.length/4},(_,i)=>b.readInt32LE(i*4))
const uints=b=>Array.from({length:b.length/4},(_,i)=>b.readUInt32LE(i*4))
const floats=b=>Array.from({length:b.length/4},(_,i)=>b.readFloatLE(i*4))
const abc=async data=>readCurves(new Uint8Array(await exportGroomAlembic(data).arrayBuffer()))

test('Humanoit editor exports 24 guide knots, 47 detailed render stations and lossless author IDs into actual Alembic',async()=>{
  const {studio,groom,tint}=fixture(4,8,3),data=editorGroomData(studio,groom,tint),file=await abc(data)
  assert.equal(detailedRenderStations,47)
  assert.deepEqual(ints(file.guide.field('nVertices')),Array(4).fill(24))
  assert.deepEqual(ints(file.render.field('nVertices')),Array(3).fill(47))
  const source=[0,2,5],guide=source.map(i=>studio.asset.links[i]),lock=source.map(i=>studio.asset.renderLockId[i])
  assert.deepEqual(ints(file.render.attr('humanoit_guide_id')),guide)
  assert.deepEqual(uints(file.render.attr('humanoit_source_id')),source)
  assert.deepEqual(uints(file.render.attr('humanoit_follicle_id')),source.map(i=>studio.asset.follicleIds[i]))
  assert.deepEqual(ints(file.render.attr('humanoit_lock_id')),lock)
  assert.deepEqual(ints(file.guide.attr('humanoit_lock_id')),Array.from(studio.asset.guideLockId))
  assert.deepEqual({
    render:ints(file.render.attr('groom_group_id')),
    guide:ints(file.guide.attr('groom_group_id'))
  },{render:[0,0,0],guide:[0,0,0,0]})
  const out=studio.view.fibers.out,P=floats(file.render.field('P'))
  const transform=(x,y,z)=>[z*100,-x*100,y*100]
  // Every even render sample is the exact editor knot, transformed to file space.
  for(let i=0;i<3;i++)for(let j=0;j<N;j++){
    const a=i*stride+3*j,d=3*(i*47+2*j),expected=transform(...out.subarray(a,a+3))
    for(let k=0;k<3;k++)assert.ok(Math.abs(P[d+k]-expected[k])<2e-5)
  }
  // Independent Hermite equation at midpoint, not just a count assertion.
  const j=6,a=3*j,b=a+3,prev=a-3,next=b+3
  const sub=(x,y)=>Array.from({length:3},(_,i)=>out[x+i]-out[y+i]),d=sub(b,a),l=sub(b,prev),r=sub(next,a),len=Math.hypot(...d)
  const midpoint=d.map((_,i)=>(out[a+i]+out[b+i])*.5+.125*len*(l[i]/Math.hypot(...l)-r[i]/Math.hypot(...r)))
  const want=transform(...midpoint),sample=P.slice(3*(2*j+1),3*(2*j+2))
  for(let k=0;k<3;k++)assert.ok(Math.abs(sample[k]-want[k])<2e-5)
  assert.ok(sample.some((v,k)=>Math.abs(v-(P[6*j+k]+P[6*j+6+k])*.5)>1e-4),'curve midpoint is not a linear resample')
})

test('generic Alembic keeps lock-based groups without editor identity',async()=>{
  const {studio,groom,tint}=fixture(4,8,3),data=editorGroomData(studio,groom,tint)
  const generic=await abc({...data,identity:undefined}),editor=await abc(data)
  assert.deepEqual(ints(generic.guide.attr('groom_group_id')),[3,11,0,3])
  assert.deepEqual(ints(generic.render.attr('groom_group_id')),[3,0,11])
  for(const key of ['guide','render']){
    assert.equal(generic[key].has('humanoit_lock_id'),false)
    assert.deepEqual(editor[key].field('P'),generic[key].field('P'))
    for(const name of ['groom_guide','groom_id','groom_root_uv','groom_width','groom_color'])
      assert.deepEqual(editor[key].attr(name),generic[key].attr(name))
  }
})

test('full synthetic HAI5 round-trip exports all 480 guides and 20,000 followers with 940,000 actual render points',async()=>{
  const {studio,groom,tint}=fixture(guides,20000),data=editorGroomData(studio,groom,tint),file=await abc(data)
  const guideCounts=ints(file.guide.field('nVertices')),renderCounts=ints(file.render.field('nVertices'))
  assert.equal(guideCounts.length,480);assert.ok(guideCounts.every(n=>n===24))
  assert.equal(renderCounts.length,20000);assert.ok(renderCounts.every(n=>n===47))
  assert.equal(file.render.field('P').length,940000*3*4)
  assert.deepEqual(ints(file.render.attr('humanoit_guide_id')),Array.from(studio.asset.links))
  assert.deepEqual(uints(file.render.attr('humanoit_follicle_id')),Array.from(studio.asset.follicleIds))
  assert.deepEqual(ints(file.render.attr('humanoit_lock_id')),Array.from(studio.asset.renderLockId))
})

test('editor export refuses corrupted station counts, stale locks, follicle and follower mappings',()=>{
  const a=fixture(),{studio,groom,tint}=a
  studio.view.fibers.ids[0]=1
  assert.throws(()=>editorGroomData(studio,groom,tint),/follower guide identity/)
  studio.view.fibers.ids[0]=studio.asset.links[0]
  studio.base={...studio.base,follicleIds:studio.asset.follicleIds.slice(1)}
  assert.throws(()=>editorGroomData(studio,groom,tint),/source follicles/)
  studio.base={...studio.base,follicleIds:studio.asset.follicleIds,renderLockId:studio.asset.renderLockId.slice()}
  studio.base.renderLockId[0]=999
  assert.throws(()=>editorGroomData(studio,groom,tint),/authored identity changed/)
  studio.base={...studio.asset,cut:'custom'}
  const data=editorGroomData(studio,groom,tint)
  data.identity.renderGuideIds[0]=1
  assert.throws(()=>validateEditorGroomIdentity(data,studio.base,studio.styled,studio.view.fibers,studio.asset,true),/identity does not match/)
  data.identity.renderGuideIds[0]=studio.asset.links[0]
  data.renderOffsets[1]--
  assert.throws(()=>exportGroomAlembic(data),/station count/)
  data.renderOffsets[1]++
  data.identity.renderGuideIds[0]=999
  assert.throws(()=>exportGroomAlembic(data),/follower identity/)
})

test('non-detailed editor output retains 24 render knots and authored identity',async()=>{
  const {studio,groom,tint}=fixture();groom.strandDetail=false
  const data=editorGroomData(studio,groom,tint),file=await abc(data)
  assert.deepEqual(ints(file.render.field('nVertices')),Array(studio.view.fibers.ids.length).fill(24))
  assert.deepEqual(ints(file.render.attr('humanoit_lock_id')),Array.from(studio.asset.renderLockId))
})

test('mesh-backed solves reject stale links or signed locks, even when the fitted view agrees',async()=>{
  const {studio,groom,tint}=fixture(4,8,3)
  const {src,fibers,links,guideLockId,renderLockId}=studio.asset
  const asset=decodeAsset(encodeAsset({src,fibers,links,guideLockId,renderLockId,
    positions:Float32Array.of(0,0,0,1,0,0,0,1,0),indices:Uint32Array.of(0,1,2)}))
  const base={...asset,cut:'custom'}
  studio.asset=asset
  const fit=override=>{
    studio.base={...base,...override}
    studio.view.fibers=children(studio.base,studio.styled,groom)
    return editorGroomData(studio,groom,tint)
  }
  const file=await abc(fit({}))
  assert.deepEqual(ints(file.render.attr('humanoit_lock_id')),[3,-1,11])
  assert.equal(file.render.has('humanoit_follicle_id'),false)
  const stale=links.slice();stale[0]=1
  assert.throws(()=>fit({links:stale}),/authored identity changed/)
  assert.throws(()=>fit({renderLockId:new Int32Array(8)}),/authored identity changed/)
  assert.throws(()=>fit({renderLockId:undefined,guideLockId:undefined}),/authored identity changed/)
})

test('folded-back detailed strands preserve the viewport tangent fallback through axis conversion',async()=>{
  const {studio,groom,tint}=fixture(),out=studio.view.fibers.out
  // At a turn the two neighbors can coincide. The viewport adds its
  // epsilon before normalizing, in portrait-local coordinates.
  out.set([.002,1.71,.004, .008,1.7,.006, .002,1.71,.004, .001,1.7,.013])
  const file=await abc(editorGroomData(studio,groom,tint)),points=floats(file.render.field('P'))
  const diff=(a,b,e=0)=>[0,1,2].map(k=>out[3*a+k]-out[3*b+k]+e)
  for(const j of [0,1]){
    const l=diff(j+1,Math.max(j-1,0),1e-9),r=diff(j+2,j,1e-9),d=Math.hypot(...diff(j+1,j))
    const [x,y,z]=[0,1,2].map(k=>(out[3*j+k]+out[3*j+k+3])*.5+
      .125*d*(l[k]/Math.hypot(...l)-r[k]/Math.hypot(...r)))
    for(const [k,v] of [z,-x,y].entries())assert.ok(Math.abs(points[3*(2*j+1)+k]-100*v)<2e-5)
  }
})

test('the editor ABC download uses fitted parity data and blocks a stale correspondence before download',async t=>{
  const {studio,groom}=fixture(4,8,3),downloads=[]
  groom.source='authored'
  const previous=globalThis.document
  globalThis.document={body:{append(){}},createElement(tag){
    assert.equal(tag,'a');return {click(){downloads.push({name:this.download,blob:this.href})},remove(){}}
  }}
  t.after(()=>{if(previous)globalThis.document=previous;else delete globalThis.document})
  t.mock.method(URL,'createObjectURL',blob=>blob)
  t.mock.method(globalThis,'setTimeout',()=>{})
  const ctx={stage:{figure:{studio}},s:{name:'Synthetic',look:{groom,hairColor:'#654321'}}}
  await bake(ctx,'abc')
  assert.equal(downloads.length,1);assert.match(downloads[0].name,/\.abc$/)
  const file=readCurves(new Uint8Array(await downloads[0].blob.arrayBuffer()))
  assert.deepEqual(ints(file.render.field('nVertices')),[47,47,47])
  assert.deepEqual(uints(file.render.attr('humanoit_source_id')),[0,2,5])
  groom.density=2
  await assert.rejects(()=>bake(ctx,'abc'),/follower count/)
  groom.density=3
  studio.view.fibers.ids[0]=1
  await assert.rejects(()=>bake(ctx,'abc'),/follower guide identity/)
  assert.equal(downloads.length,1)
})
