import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Mesh} from 'three'
import {lids} from '../../src/portrait/cornea.js'
import {lashFibres} from '../../src/portrait/articulation.js'
import {fitLashCards} from '../../src/portrait/lash-attachment.js'
import {lashSettings} from '../../src/portrait/head-properties.js'
import {installLashOrder,lashCorrespondence} from '../../scripts/character-runtime/lash-order.mjs'
import {attachPortrait} from '../../src/character/portrait.js'
import {attachDetail} from '../../src/character/detail.js'
import {readArray} from '../../src/character/arrays.js'
import {lashLayout} from '../../src/character/lash-layout.js'
import {fitLashGuides} from '../../src/head/lash-guides.js'
import {lashCoverage} from '../../src/portrait/lash-coverage.js'

// Three unevenly spaced follicles per lid. Their arc intervals are .1
// and .3 cm, including depth. The middle one has a tucked root station.
const order=[4,7,11,8,0,3,9,1,2,6,5,10]
function fixture(){
  const layout={lashSurface:2,lashVariation:1,carduv:[],cardBend:[],cardQuads:[],
    eyeLeft:[],eyeRight:[],teeth:[],toothUV:[]}
  const assetLashes=[]
  for(const id of order){
    const s=id%3,side=id<6?-1:1
    const x=side*(3+[0,.08,.26][s]),y=id%6<3?11:10,z=1+[0,.06,.3][s]
    const n=s+3,start=assetLashes.length/3
    for(let j=0;j<n;j++){
      const t=s===1?Math.max(0,j-1)/2:j/(n-1)
      for(const edge of [0,1]){
        assetLashes.push(x+(edge-.5)*.04,y+t,z+.1*(j-Number(s===1)))
        layout.carduv.push(.05*id+.01*edge,.8-.02*t)
      }
      if(j){
        const a=start+2*j-2
        layout.cardQuads.push(a,a+2,a+3,a+1)
        layout.cardBend.push((id%2?1:-1)*(.5+.01*j))
      }
    }
  }
  const n=order.length,mirror=Array.from({length:n},(_,i)=>i)
  const portrait={assetLashes,layout,mirror,markers:[],fit:{gains:mirror.map(()=>1),transform:[]},
    gauges:['innerEyes','outerEyes','mouthWidth','lipHeight'].map(id=>({id,a:0,b:1})),
    roots:order,rootOffsets:[...mirror,n],rootWeights:mirror.map(()=>1)}
  const body={headCount:n,originMesh:new Float32Array(n*3),headEnd:0,quads:[]}
  const detail={},blocks=[]
  let offset=0
  function put(key,type,a){
    detail[key]=[type,offset,a.length]
    const pad=(8-a.byteLength%8)%8
    blocks.push(Buffer.from(a.buffer),Buffer.alloc(pad))
    offset+=a.byteLength+pad
  }
  put('skinField','f4',Float32Array.from(mirror,i=>+(i===0)))
  put('skinMean','f4',Float32Array.of(1,2,3))
  put('skinAxes','i2',Int16Array.of(1,0,0))
  put('skinInputs','f4',Float32Array.of(.5))
  put('lashMean','f4',Float32Array.from(assetLashes,(_,i)=>i===0?1e-8:Math.sin(i)*.25))
  put('lashAxes','i2',Int16Array.from(assetLashes,(_,i)=>i%120))
  put('lashInputs','f4',Float32Array.of(.001,.002,.003,.004,.005,.006))
  const spec={body:{headCount:n},portrait,detail}
  const assets=new Map([['model.json',Buffer.from(JSON.stringify(spec))],['detail.student',Buffer.concat(blocks)]])
  return {body,assets}
}
const read=m=>JSON.parse(m.assets.get('model.json'))
function decode(m,spec=read(m)){
  const head={patches:[]}
  attachPortrait(head,spec.portrait)
  attachDetail(head,m.body,spec.detail,m.assets.get('detail.student'))
  return head
}

test('guide order follows each eye from its inner corner without reassigning folds or seeded styles',()=>{
  const m=fixture(),old=decode(m)
  const result=installLashOrder(m)
  assert.equal(result.cards,12)
  assert.equal(result.cells,36)
  assert.equal(result.fitted,4)
  const head=decode(m),{cards,cells}=lashCorrespondence(old,head)
  assert.deepEqual(cards.map(i=>order[i]),Array.from({length:12},(_,i)=>i))
  assert.deepEqual([...head.stripTop],[1,1,1,0,0,0,1,1,1,0,0,0])
  assert.deepEqual([...head.stripCounts],[3,4,5,3,4,5,3,4,5,3,4,5])
  assert.deepEqual(head.assetLashes,old.assetLashes)
  for(const [i,j] of cells.entries()){
    assert.equal(head.lashFans.bend[i],old.lashFans.bend[j])
    assert.deepEqual(head.lashFans.quads.slice(4*i,4*i+4),old.lashFans.quads.slice(4*j,4*j+4))
  }
  const custom=old.assetLashes.map((x,i)=>x+.01*Math.cos(i))
  assert.deepEqual(fitLashGuides(head,custom),fitLashGuides(old,custom))
  const paint=h=>lashCoverage('LongCurl',{...h,lashAtlas:{fans:h.lashFans,vertex:h.lashAtlasVertex,uv:h.lashAtlasUV}})
  assert(Buffer.from(paint(head).buffer).equals(Buffer.from(paint(old).buffer)))
  const {layout,assetLashes}=read(m).portrait
  // An asymmetrically raised eye must not reclassify the opposite lower lid.
  const raised=assetLashes.map((x,i)=>i%3===1&&assetLashes[i-1]>0?x+3:x)
  assert.deepEqual(lashLayout(layout,raised),lashLayout(layout,assetLashes))
  assert.throws(()=>installLashOrder(m),/fitted lash atlas/)
})

test('individual fibre seeds and export column identities survive anatomical ordering',t=>{
  const m=fixture(),old=decode(m)
  installLashOrder(m)
  const next=decode(m),anchor=new Float32Array(3*(Math.max(...lids.flat(2))+1)),triangles=[]
  for(const [side,pair] of lids.entries())for(const [top,row] of pair.entries()){
    for(const [i,id] of row.entries()){
      anchor.set([(side?1:-1)*(.02+.024*i/(row.length-1)),top?.1:.11,.01],3*id)
      if(i)triangles.push(row[i-1],id,0)
    }
  }
  const data={anchor,triangles}
  function display(h){
    const lashBase=h.assetLashes.map(x=>x*.01)
    const layout={...h,lashBase,blinkLeft:0,blinkRight:1,
      lashAtlas:{vertex:h.lashAtlasVertex,fans:h.lashFans,uv:h.lashAtlasUV}}
    const head={anchor,lashes:lashBase,layout,raw:[.75,0]}
    const group=new Group(),fallback=new Mesh()
    fallback.name='Lashes'
    group.add(fallback)
    const strands=lashFibres(group,head,data)
    t.after(()=>strands.dispose())
    const fit=fitLashCards(layout,data)
    return {columns:fit.bindings.map(({id,guide})=>[id,guide]),fibres(lashStyle,fiberSeed){
      strands.update({...head,lashStyle},{faceFidelity:true,creatorLashes:lashSettings({}),fiberSeed})
      return group.getObjectByName('Articulated lashes').userData.faceFibers
    }}
  }
  const a=display(old),b=display(next),{cells}=lashCorrespondence(old,next)
  for(const [i,column] of b.columns.entries()){
    const n=old.strips.length
    assert.deepEqual(column,a.columns[i<n?i:n+cells[i-n]])
  }
  for(const style of ['LongCurl','ShortSparse'])for(const seed of [0,47]){
    const u=a.fibres(style,seed),v=b.fibres(style,seed)
    assert(u.roots.length>0)
    for(const key of ['roots','points','widths','colors'])assert.deepEqual(u[key],v[key])
  }
})

test('root footprints integrate arc curvature, retain linear motion and never cross a lid boundary',()=>{
  const m=fixture()
  installLashOrder(m)
  const {roots,rootOffsets,rootWeights}=read(m).portrait
  for(let i=0;i<order.length;i++){
    const a=rootOffsets[i],b=rootOffsets[i+1],ids=roots.slice(a,b),w=rootWeights.slice(a,b)
    if(i%3!==1){
      assert.deepEqual(ids,[i])
      assert.deepEqual(w,[1])
      continue
    }
    assert.deepEqual(ids,[i,i-1,i+1])
    assert(w.every(x=>x>0))
    assert(Math.abs(w[0]+w[1]+w[2]-1)<1e-12)
    assert(Math.abs(-.1*w[1]+.3*w[2])<1e-12)
    assert(Math.abs(.01*w[1]+.09*w[2]-.005**2/3)<1e-12)
  }
})

test('all solved variants retain fine movement and skin data while using their measured reach',()=>{
  const m=fixture(),old=decode(m),prev=read(m),before=m.assets.get('detail.student')
  const result=installLashOrder(m)
  const next=read(m),head=decode(m)
  const end=prev.detail.lashMean[1]
  assert.deepEqual(before.subarray(0,end),m.assets.get('detail.student').subarray(0,end))
  assert.deepEqual(head.reliefModel.evaluate(0),old.reliefModel.evaluate(0))
  for(const k of ['lashMean','lashAxes','lashInputs'])assert(!Object.hasOwn(next.detail,k))
  assert.equal(result.styles,6)
  const n=head.assetLashes.length
  for(const [i,peak] of head.lashModesScale.entries()){
    const a=old.lashModes.subarray(i*n,(i+1)*n),b=head.lashModes.subarray(i*n,(i+1)*n)
    assert.equal(peak,Math.max(...a.map(Math.abs)))
    assert.equal(Math.max(...b.map(Math.abs)),1)
    assert(b[0]>0)
    for(let j=0;j<n;j++)assert(Math.abs(b[j]*peak-a[j])<=peak/32767)
  }
  const copy=fixture()
  installLashOrder(copy)
  assert.deepEqual(copy.assets,m.assets)
})

test('incomplete or mismatched lash spans fail without changing either input',()=>{
  for(const change of [
    s=>s.portrait.layout.cardQuads.reverse(),
    s=>s.portrait.rootWeights[1]=0,
    s=>s.portrait.rootOffsets[1]++,
    s=>s.detail.lashAxes[1]-=4,
    s=>s.detail.skinInputs[2]+=4,
    s=>s.portrait.layout.lashOrder=2,
  ]){
    const m=fixture(),spec=read(m)
    change(spec)
    m.assets.set('model.json',Buffer.from(JSON.stringify(spec)))
    const original=new Map([...m.assets].map(([name,bytes])=>[name,Buffer.from(bytes)]))
    assert.throws(()=>installLashOrder(m),/lash/i)
    assert.deepEqual(m.assets,original)
  }
  const m=fixture()
  installLashOrder(m)
  for(const change of [
    s=>s.detail.lashMean=s.detail.skinMean,
    s=>s.detail.lashCodes[2]--,
    s=>s.portrait.layout.lashOrder=4,
    s=>delete s.detail.lashReach
  ]){
    const spec=read(m)
    change(spec)
    assert.throws(()=>decode(m,spec),/lash/i)
  }
  const codes=readArray(m.assets.get('detail.student'),read(m).detail.lashCodes)
  codes[0]=-32768
  assert.throws(()=>decode(m),/lash variants/)
})
