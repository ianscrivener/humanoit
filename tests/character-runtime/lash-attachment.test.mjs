import test from 'node:test'
import assert from 'node:assert/strict'
import {installLashAttachment} from '../../scripts/character-runtime/lash-attachment.mjs'
import {attachPortrait} from '../../src/character/portrait.js'
import {lashNormals,sampleLashCells} from '../../src/character/lash-surface.js'
import {normals} from '../../src/math/mesh.js'
import {lashCoverage} from '../../src/portrait/lash-coverage.js'

// Synthetic upper and lower cards. The upper root includes a folded station,
// and the two cards have distinct winding diagonals and disjoint lid patches.
function fixture(){
  const portrait={markers:[],mirror:[0,1,2,3,4,5],fit:{gains:[1,1,1,1,1,1],transform:[1,0,0,0,0,1,0,0,0,0,1,0]},
    gauges:['innerEyes','outerEyes','mouthWidth','lipHeight'].map(id=>({id,a:0,b:1})),
    layout:{lashSurface:1,lashVariation:1,eyeLeft:[],eyeRight:[],teeth:[],toothUV:[],
      cardfaces:[9,7,6,9,6,8,0,2,1,1,2,3,2,4,3,3,4,5],
      carduv:[0,1,1,1,0,1,1,1,0,0,1,0,1,0,0,0,1,1,0,1]},
    roots:[0,1,3],rootWeights:[.45,.55,1],rootOffsets:[0,2,3],
    assetLashes:[-1,9,.4,1,9,0,-1,10,0,1,10,.1,-1,12,1,1,12,1,1,4,1,-1,4,1,1,6,0,-1,6,.8]}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify({portrait}))]])
  const native=[-1,10,0,1,10,0,0,10,1,1,6,0,1,6,2,0,6,0]
  return {assets,body:{triangles:[0,1,2,3,4,5]},head:{native,mask:portrait.fit.gains}}
}
const read=m=>JSON.parse(m.assets.get('model.json')).portrait
function unpack(portrait){
  const head={patches:[]}
  attachPortrait(head,portrait)
  return head
}

test('lash roots get a local surface taper without mixing lids or changing guide indices',()=>{
  const m=fixture(),old=unpack(read(m))
  const result=installLashAttachment(m)
  assert.deepEqual(result,{cards:2,drivers:6,added:3,cells:3,triangles:12})
  const p=read(m),next=unpack(p)
  for(const key of ['assetLashes','strips','stripTop','stripCounts'])assert.deepEqual(next[key],old[key])
  assert.deepEqual(next.rootIds,Uint16Array.from([0,1,2,3,4,5]))
  assert.deepEqual(next.rootOffsets,Uint32Array.from([0,3,6]))
  const w=next.rootWeights
  assert(w.every(x=>x>0)&&w[0]<old.rootWeights[0]&&w[1]<old.rootWeights[1])
  assert.equal(w[4]*2,w[5])
  assert(Math.abs(w[0]+w[1]+w[2]-1)<1e-7)
  assert(Math.abs(w[3]+w[4]+w[5]-1)<1e-7)
  assert.throws(()=>installLashAttachment(m),/fitted lash/)
  const other=fixture()
  installLashAttachment(other)
  assert.deepEqual(other.assets,m.assets)
})

test('four-sided cells retain winding, UV extent, shape and normals through guide motion',()=>{
  const m=fixture(),old=unpack(read(m))
  installLashAttachment(m)
  const p=read(m),next=unpack(p),{lashFans:fans,lashAtlasFaces:faces}=next
  assert(!Object.hasOwn(p.layout,'cardfaces'))
  assert.equal(fans.count,10)
  assert.deepEqual(next.lashAtlasUV.subarray(0,20),old.lashAtlasUV)
  assert.equal(next.lashAtlasVertex.length,13)
  assert.equal(next.lashAtlasUV.length,26)
  assert.equal(faces.length,36)
  for(let i=0;i<faces.length;i+=3){
    const k=Math.floor(i/12)
    assert.equal(faces[i],fans.quads[4*k+i/3%4])
    assert.equal(faces[i+1],fans.quads[4*k+(i/3+1)%4])
    assert.equal(faces[i+2],fans.count+k)
  }
  for(const bend of [0,.06,-.13]){
    const coords=new Float32Array(39)
    coords.set(old.assetLashes.map((x,i)=>x+bend*Math.sin(3*i)))
    const original=normals(coords,old.lashAtlasFaces)
    const updated=new Float32Array(coords.length)
    sampleLashCells(fans,coords,3)
    lashNormals(fans,coords,updated)
    for(let i=0;i<30;i++)assert(Math.abs(original[i]-updated[i])<.0001)
    for(const [i,[l,r]] of [[1,2],[3,4],[9,6]].entries())for(let k=0;k<3;k++){
      const center=.5*(coords[3*l+k]+coords[3*r+k])
      assert(Math.abs(coords[3*(10+i)+k]-center)<.00005)
    }
  }
})

test('invalid lash stencils, folds and unsigned cell data fail closed',()=>{
  for(const corrupt of [
    m=>{m.body.triangles=[0,1,2]},
    m=>{m.head.mask=[1]},
    m=>{const portrait=read(m);portrait.layout.cardfaces.splice(3,3,9,8,6)
      m.assets.set('model.json',Buffer.from(JSON.stringify({portrait})))}
  ]){
    const m=fixture()
    corrupt(m)
    const original=m.assets.get('model.json')
    assert.throws(()=>installLashAttachment(m),/lash/)
    assert.equal(m.assets.get('model.json'),original)
  }
  const valid=fixture()
  installLashAttachment(valid)
  for(const corrupt of [
    l=>l.cardBend.pop(),l=>{l.cardBend[0]=NaN},l=>{l.cardBend[0]=1},
    l=>l.cardQuads.reverse(),l=>l.cardQuads.pop(),l=>{l.cardfaces=[1,2,3]}
  ]){
    const p=read(valid)
    corrupt(p.layout)
    assert.throws(()=>unpack(p),/lash/)
  }
})

test('the arc fit keeps a tucked root coincident and the painted bounds unchanged',()=>{
  const m=fixture(),p=read(m)
  p.assetLashes.push(-1,11.7,.9,1,11.7,.9)
  p.layout.cardfaces.splice(-6,6,2,10,3,3,10,11,10,4,11,11,4,5)
  p.layout.carduv.push(0,.75,1,.75)
  p.layout.carduv=p.layout.carduv.map((x,i)=>i%2?.3+.1*x:.15+.01*x)
  m.assets.set('model.json',Buffer.from(JSON.stringify({portrait:p})))
  const before=unpack(p)
  installLashAttachment(m)
  const after=unpack(read(m)),u=before.lashAtlasUV,v=after.lashAtlasUV
  assert.deepEqual(after.strips,before.strips)
  assert.deepEqual(v.slice(0,4),v.slice(4,8))
  assert(v[0]>u[0]&&v[2]<u[2]&&v[8]>u[8]&&v[10]<u[10])
  assert(v[21]<u[21]&&v[21]===v[23])
  assert(u.every((value,i)=>Math.abs(value-v[i])<2e-7))
  const paint=h=>lashCoverage('LongCurl',{...h,lashAtlas:{uv:h.lashAtlasUV,vertex:h.lashAtlasVertex,fans:h.lashFans}})
  assert(Buffer.from(paint(before).buffer).equals(Buffer.from(paint(after).buffer)))
})
