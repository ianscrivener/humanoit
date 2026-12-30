import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Group,Vector3} from 'three'
import {createBeard} from '../../src/portrait/beard.js'
import {beardPresets,beardZones,validateFidelity} from '../../src/portrait/fidelity-settings.js'
import {topology} from '../../src/math/mesh.js'

// Small, disconnected skin patches on the sideburn, jaw, underside and cheek.
const patches=[
  [64,1559,61, 72,1559,61, 64,1571,61],
  [42,1507,78, 55,1507,78, 42,1511,78],
  [10,1489,69, 21,1489,69, 10,1489,81],
  [42,1543,95, 56,1543,95, 42,1553,95]
]
function sample(data=patches,indices=Array.from({length:12},(_,i)=>i)){
  const anchor=new Float32Array(24049*3)
  anchor.set(data.flat().map(x=>x*.001))
  for(const [a,b,y] of [[12104,21062,1.542],[2878,6130,1.53]]){
    anchor.set([0,y,.11],a*3)
    anchor.set([.028,y,.11],b*3)
  }
  const face=new Group()
  const update=createBeard({anchor,triangles:indices,topology:topology(anchor.length/3,indices)},face)
  return (options,positions=anchor)=>{
    update({anchor},{faceFidelity:true,beardDensity:100,beardCheeks:100,
      beardLengthMm:3,beardVariation:0,beardCurl:0,fuzzDensity:0,...options},positions)
    return face.getObjectByName('Beard').userData.faceFibers
  }
}
function point(f,i,j){
  return new Vector3().fromArray(f.points,(i*(f.segments+1)+j)*3)
}
function arc(f,i){
  let s=0
  for(let j=0;j<f.segments;j++)s+=point(f,i,j).distanceTo(point(f,i,j+1))
  return s
}

for(const [k,name] of beardZones.entries())test('independent '+name+' density, length, shave and direction',()=>{
  const draw=sample(),base=draw(),key='beard'+name
  const only={beardDensity:0,[key+'Density']:100}
  const one=draw(only)
  assert.ok(one.roots.length>5)
  assert.deepEqual(one.roots,base.roots.filter(r=>r.j===k*9))
  assert.deepEqual(draw({...only,[key+'LengthMm']:0}).shavedRoots,one.roots)
  const trim=draw({...only,[key+'LengthMm']:6})
  for(let i=0;i<trim.roots.length;i++)assert.ok(Math.abs(arc(trim,i)-.006)<1e-6)
  const tilted=draw({...only,[key+'Direction']:65})
  const swirl=draw({...only,[key+'Swirl']:100})
  assert.deepEqual(swirl.roots,one.roots)
  assert.notDeepEqual(swirl.points,one.points)
  assert.notDeepEqual(tilted.points,one.points)
  assert.notDeepEqual(swirl.points,draw({...only,[key+'Swirl']:-100}).points)
  assert.deepEqual(draw({...only,...beardPresets.Bare}).shavedRoots,[])
  assert.throws(()=>validateFidelity({[key+'LengthMm']:-.6}))
  assert.deepEqual(draw({[key+'Density']:-1,[key+'LengthMm']:-1}),base)
})

test('seed changes variation and pigment while retaining every attachment',()=>{
  const draw=sample(),base=draw({beardVariation:50}),other=draw({beardVariation:50,fiberSeed:27})
  const anchors=data=>data.roots.map(({diameter,...r})=>r)
  assert.deepEqual(anchors(base),anchors(other))
  assert.notDeepEqual(base.points,other.points)
  assert.notDeepEqual(base.colors,other.colors)
  assert.deepEqual(base,draw({beardVariation:50,fiberSeed:0}))
})

test('a painted guide takes priority over a regional whirl and direction',()=>{
  const draw=sample(),guide={region:'beard',tool:'guide',strength:1,radius:5,
    points:[[.066,1.562,.061],[.068,1.566,.061]]}
  const options={beardDensity:.0001,faceGroom:[guide]},base=draw(options)
  assert.equal(base.roots.length,1)
  assert.ok(base.roots[0].guide&&base.roots[0].j===0)
  assert.deepEqual(draw({...options,beardSideburnSwirl:100,beardSideburnDirection:-70}),base)
})

test('a painted guide follows a rising fold along the shaft, keeping length',()=>{
  const skin=[[41,1524,96, 53,1524,96, 41,1537,96, 47,1512,96]]
  const draw=sample(skin,[0,1,2,1,0,3])
  const guide={region:'beard',tool:'guide',strength:1,radius:10,
    points:[[.047,1.525,.096],[.047,1.52,.096],[.05,1.517,.096]]}
  const look={beardDensity:.0001,faceGroom:[guide],beardLift:0}
  const base=draw(look)
  assert.equal(base.roots.length,1)
  assert.ok(base.roots[0].guide)
  const posed=Float32Array.from(skin[0],x=>x*.001)
  posed[11]+=.011
  const lifted=draw(look,posed)
  assert.deepEqual(point(lifted,0,0),point(base,0,0))
  assert.ok(Math.abs(arc(base,0)-arc(lifted,0))<1e-6)
  for(let j=0;j<lifted.segments;j++){
    for(let k=1;k<=10;k++){
      const p=point(lifted,0,j).lerp(point(lifted,0,j+1),k/10)
      assert.ok(p.z>.096+Math.max(0,(1.524-p.y)*11/12))
    }
  }
  assert.deepEqual(draw(look),base)
})

test('distant skin motion lifts long guides beyond the adjacent rings without moving short roots',()=>{
  const patches=[
    [41,1524,96, 53,1524,96, 41,1537,96],
    [41,1504,96, 53,1504,96, 47,1509,96]
  ]
  const draw=sample(patches,[0,1,2,3,4,5])
  const stroke={region:'beard',tool:'guide',strength:1,radius:10,points:[[.046,1.526,.096],[.046,1.502,.096]]}
  const look={beardDensity:.0001,faceGroom:[stroke],beardLift:0}
  const base=structuredClone(draw(look)),positions=Float32Array.from(patches.flat(),v=>v*.001)
  for(const i of [11,14,17])positions[i]+=.012
  const raised=draw(look,positions)
  assert.equal(raised.roots.length,1)
  assert.deepEqual(point(raised,0,0),point(base,0,0))
  assert.ok(point(raised,0,raised.segments).z>point(base,0,base.segments).z+.005)
  assert.ok(Math.abs(arc(raised,0)-.024)<1e-6)
  const trim={...look,faceGroom:[{...stroke,points:[stroke.points[0],[.046,1.524,.096]]}]}
  assert.deepEqual(draw(trim,positions),sample(patches,[0,1,2,3,4,5])(trim))
})

test('photo sites survive reload, suppress unmeasured roots and allow artist density edits',async()=>{
  const {readFidelity}=await import('../../src/portrait/fidelity-file.js')
  const {beardPatch}=await import('../../src/portrait/beard-fit.js')
  const draw=sample(),base=draw()
  const root=base.roots.find(r=>r.j===27)
  const row=Buffer.alloc(7)
  row.writeUInt32LE(root.id)
  row.writeUInt16LE(65535,4)
  const field={version:1,data:[row.toString('base64')]}
  const pair=n=>[Array(n*3).fill(0),Array(n*3).fill(0)]
  const fit={faceFidelity:true,faceGroomPhoto:{beard:pair(169),mustache:pair(55),beardSites:field}}
  const loaded=readFidelity(JSON.parse(JSON.stringify(fit)))
  assert.deepEqual(draw(loaded).roots.map(r=>r.id),[root.id])
  assert.equal(draw({...loaded,beardDensity:0}).roots.length,0)
  const stroke={region:'beard',tool:'density',value:0,points:[[.045,1.545,.095]],radius:20,strength:1,softness:0}
  assert.equal(draw({...loaded,faceGroom:[stroke]}).roots.length,0)
  assert.deepEqual(draw(loaded).roots.map(r=>r.id),[root.id])
  assert.equal(draw().roots.length,base.roots.length)
  const patch=beardPatch({},fit,{triangles:[0,1,2]})
  assert.deepEqual(patch.faceGroomPhoto.beardSites,field)
  delete fit.faceGroomPhoto.beardSites
  assert.equal(beardPatch(patch,fit,{triangles:[0,1,2]}).faceGroomPhoto.beardSites,undefined)
  for(const bad of [null,{...field,version:9},{version:1,data:['a'.repeat(2050)]},
    {version:1,data:[Buffer.concat([row,row]).toString('base64')]},{version:1,data:['!!!!']}]){
    assert.throws(()=>readFidelity({...fit,faceGroomPhoto:{...fit.faceGroomPhoto,beardSites:bad}}),/photo fit/)
  }
})
