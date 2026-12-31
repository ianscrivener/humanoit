import test from 'node:test'
import assert from 'node:assert/strict'
import {readGarmentFile} from '../../src/clothing/garment-file.js'
import {cutGarment,exampleCut} from '../../scripts/fit/room-cut.mjs'
import {fittedPanel} from '../../scripts/fit/room-panels.mjs'
import {syntheticPacket} from './room-section-fixture.mjs'

const cut=(packet,recipe=exampleCut(packet))=>cutGarment(packet,recipe).items[0].geometry.parts
const edge=(part,count)=>part.positions.slice(-3*(count+1))

test('the editable example produces ordinary project data with bound cuffs on both arms',async()=>{
  const packet=syntheticPacket(),recipe=exampleCut(packet)
  const file=cutGarment(packet,recipe)
  const saved=await readGarmentFile(JSON.parse(JSON.stringify(file)))
  assert.equal(saved.type,'projectGarment')
  assert.equal(JSON.stringify(file).includes(packet.id),false)
  const parts=saved.geometry.parts
  assert.deepEqual(parts.map(p=>p.region),['bodice','waistband','sleeves','cuffs','sleeves','cuffs'])
  for(const [i,n] of [[2,32],[4,32]]){
    const rim=edge(parts[i],n)
    assert.deepEqual(rim,edge(parts[i+1],n))
    assert.deepEqual(rim.slice(0,3),rim.slice(-3))
    assert.ok(parts[i].uv.at(-2)>100)
    assert.ok(i===2?rim[0]>600:rim[0]<-600)
  }
  const tighter=structuredClone(recipe)
  tighter.panels[1].rows[1][1]-=5
  const edited=cut(packet,tighter)
  assert.notDeepEqual(edited[2].positions,parts[2].positions)
  assert.deepEqual(edge(edited[2],32),edge(parts[2],32))
  assert.deepEqual(edited[4],parts[4])
})

test('a larger support moves the sleeve and its binding but preserves the torso',()=>{
  const narrow=syntheticPacket(),wide=syntheticPacket({armRadius:42})
  const recipe=exampleCut(narrow)
  assert.throws(()=>cut(wide,recipe),/revision/)
  const a=cut(narrow,recipe),b=cut(wide,exampleCut(wide))
  assert.deepEqual(a[0],b[0])
  for(const i of [2,4]){
    // Front (+Z) lies a quarter turn from the seam on the right arm,
    // three quarters on the left. Original cut would be inside 42 mm.
    const z=3*(i===2?24:8)+2
    assert.ok(Math.abs(edge(a[i],32)[z]-36)<.1)
    assert.ok(Math.abs(edge(b[i],32)[z]-46)<.1)
    assert.deepEqual(edge(b[i],32),edge(b[i+1],32))
    assert.notDeepEqual(a[i+1].positions,b[i+1].positions)
  }
})

test('span a front hollow without changing the rear or inventing an absent section',()=>{
  const section={
    min:0,max:20,levels:[0,10,20],
    frame:y=>({origin:[0,y,0],front:[0,0,1],across:[1,0,0]}),
    at:y=>[[0,40],[30,70],[60,0],[0,-60],[-60,0],[-30,70]].map(([x,z])=>[x,y,z])
  }
  const control={support:'torso',region:'jersey',rows:[[0,3],[20,3]],count:16}
  const [plain]=fittedPanel(section,control)
  const [bridged]=fittedPanel(section,{...control,bridge:true})
  assert.ok(plain.positions[26]<45)
  assert.equal(bridged.positions[26],73)
  assert.equal(plain.positions[2],bridged.positions[2])
  assert.throws(()=>fittedPanel({...section,missing:[10]},control),/Missing section/)
  assert.throws(()=>fittedPanel(section,{...control,rows:[[20,4],[10,5]]}),/increasing/)
  assert.throws(()=>fittedPanel(section,{...control,bands:[
    {edge:'start',region:'a',width:12,lift:1},{edge:'end',region:'b',width:9,lift:1}
  ]}),/overlap/)
})
