import test from 'node:test'
import assert from 'node:assert/strict'
import {Color,Mesh} from 'three'
import {toes} from '../../src/extremities/controls.js'
import {beds,nailBeds} from '../../src/epic/digits.js'
import {bedResponse,enamelMaps} from '../../src/extremities/toe-enamel.js'
import {syncToePlates,disposeToePlates} from '../../src/extremities/toe-plates.js'

test('thickness reduces bed contrast, with greater attenuation of blue than red',()=>{
  const source=new Color(.24,.18,.16),keratin=new Color(.6,.53,.49)
  const response=t=>bedResponse(source.clone(),keratin,t,0)
  const thinner=response(.3),thicker=response(.9)
  for(const k of ['r','g','b']){
    assert.ok(Math.abs(response(0)[k]-source[k])<1e-8)
    assert.ok(source[k]<thinner[k]&&thinner[k]<thicker[k]&&thicker[k]<keratin[k])
  }
  const gain=k=>(thicker[k]-source[k])/(keratin[k]-source[k])
  assert.ok(gain('r')<gain('g')&&gain('g')<gain('b'))
})

test('plate finish is portable, filtered and oriented along the growth axis',()=>{
  const {normalMap,roughnessMap,metalnessMap}=enamelMaps()
  assert.equal(roughnessMap,metalnessMap)
  assert.ok(normalMap.generateMipmaps&&roughnessMap.generateMipmaps)
  let dx=0,dy=0
  const rough=new Set()
  const {data}=normalMap.image
  for(let i=0;i<data.length;i+=4){
    dx+=Math.abs(data[i]-127.5);dy+=Math.abs(data[i+1]-127.5)
    assert.ok(data[i+2]>235)
    rough.add(roughnessMap.image.data[i+1])
    assert.equal(roughnessMap.image.data[i+2],255)
  }
  assert.ok(dx>2*dy&&rough.size>20)
  normalMap.dispose();roughnessMap.dispose()
})

// Synthetic flat beds with one pressure sample per distal pad.
function fixture(){
  const body={nailBeds,engine:'epic',anchor:[],jointNames:[],jointBase:[],jointRotation:[],offsets:[],jointIds:[],nailMask:[]}
  const pads=[]
  for(const sign of [1,-1])for(const toe of toes){
    const id=body.jointNames.length
    body.jointNames.push(toe+'_02_'+(sign===1?'l':'r'))
    body.jointBase.push(0,0,0)
    body.jointRotation.push(0,0,0,1)
    const [lo,hi,x,r]=beds[toe+'_02']
    function add(u,v,mask){
      body.anchor.push(sign*(lo+(v+1)*(hi-lo)*.5)*.001,mask?0:-.01,(x*sign+u*r)*.001)
      body.offsets.push(body.jointIds.length)
      body.jointIds.push(id)
      body.nailMask.push(mask)
    }
    pads.push(body.jointIds.length)
    add(0,0,0)
    for(const u of [-.6,0,.6])for(const v of [-.5,0,.5])add(u,v,1)
  }
  const mesh=new Mesh()
  const m={restPositions:body.anchor,positions:body.anchor,digits:{toePlates:100}}
  function sync(load,nailTint=0){
    m.footPressure=load===null?null:new Float32Array(body.nailMask.length)
    if(m.footPressure)m.footPressure[pads[0]]=load
    syncToePlates({body,mesh,m,look:{nailTint,nailColor:'#71432c'}})
    return mesh.children[0].children
  }
  return {mesh,sync}
}

test('local pad pressure lightens only the loaded bed, never solid polish',()=>{
  const {mesh,sync}=fixture()
  const [left,second]=sync(0)
  const attr=left.geometry.attributes.color,rest=attr.array.slice(),prior=second.geometry.attributes.color.version
  sync(.8)
  assert.ok(attr.getY(0)>rest[1])
  assert.equal(second.geometry.attributes.color.version,prior)
  const version=attr.version
  sync(.80001)
  assert.equal(attr.version,version)
  sync(null)
  assert.deepEqual(attr.array,rest)
  sync(0,100)
  const painted=attr.array.slice()
  sync(1,100)
  assert.deepEqual(attr.array,painted)
  disposeToePlates(mesh)
})

test('plate-local UVs keep millimetre scale, maps are shared and disposed once',()=>{
  const {mesh,sync}=fixture()
  const plates=sync(0)
  const {normalMap,roughnessMap}=plates[0].material[0]
  for(const p of plates){
    const {uv,position}=p.geometry.attributes
    assert.equal(p.material[0].normalMap,normalMap)
    assert.equal(p.material[0].roughnessMap,roughnessMap)
    for(let i=0;i<uv.count;i++)for(const axis of ['getX','getY']){
      assert.ok(Math.abs((uv[axis](i)-uv[axis](0))*.024-position[axis](i))<1e-7)
    }
  }
  let releases=0
  for(const texture of [normalMap,roughnessMap])texture.addEventListener('dispose',()=>releases++)
  disposeToePlates(mesh)
  assert.equal(releases,2)
})
