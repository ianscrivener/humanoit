import assert from 'node:assert/strict'
import test from 'node:test'
import {Quaternion,Vector3} from 'three'
import {addGarmentPreset,garmentPresets} from '../../src/clothing/atelier.js'
import {cutPanels,refitStretch} from '../../src/clothing/stretch-fit.js'
import {poseProjectGeometry} from '../../src/clothing/project-geometry.js'
import {addGarment,createGarment,duplicateGarment,editRegion,normalizeWardrobe,packWardrobe,resetGarment,resetRegion} from '../../src/clothing/wardrobe.js'
import {underLayer} from '../../src/clothing/definitions.js'

function shoes(){
  return {version:1,closed:true,shoe:{sections:[
    [-52,12,50,0,-4],[-30,35,54,21,-4],[24,38,31,35,-5],[70,43,29,38,-6],
    [110,52,47,0,-9,3],[150,46,39,0,-9,2],[195,2,4,0,-7]],
    heel:{from:-45,to:0,bottom:-9,taper:.68}}}
}
const trim=()=>({region:'detail',positions:[0,0,0,12,0,0,0,10,0],indices:[0,1,2],uv:[0,0,12,0,0,10]})
const prop=()=>({version:1,parts:[trim()],anchor:'head'})
const approx=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,a+' ≠ '+b)
const roundtrip=wardrobe=>normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe))))

test('custom footwear travels with the project and hides competing shoes in either order',()=>{
  const s={look:{}}
  const boots=addGarmentPreset(s,'boots')
  const geometry=shoes()
  const pumps=addGarment(s.wardrobe,'projectShoes',{geometry,name:'Private pair',
    regions:{upper:{material:{color:'#863522'}}}})
  assert.ok(!garmentPresets.some(item=>item.type==='projectShoes'||item.type==='projectProp'))
  assert.ok(!boots.visible&&pumps.visible)
  assert.equal(underLayer(s.look,s.wardrobe.items).closedFootwear,true)
  assert.equal(pumps.regions.upper.material.color,'#863522')
  editRegion(pumps,'whole','fit','length',107)
  editRegion(pumps,'lining','material','opacity',.5)
  assert.equal(underLayer(s.look,s.wardrobe.items).closedFootwear,undefined)
  assert.deepEqual(roundtrip(s.wardrobe),s.wardrobe)
  resetRegion(pumps,'whole')
  assert.equal(pumps.regions.whole.fit.length,100)
  assert.equal(pumps.regions.lining.material.opacity,1)
  const copy=duplicateGarment(s.wardrobe,pumps.id)
  copy.geometry.shoe.sections[0][2]=12
  assert.deepEqual(pumps.geometry.shoe,geometry.shoe)
  assert.deepEqual(resetGarment(s.wardrobe,pumps.id).geometry.shoe,geometry.shoe)
  addGarmentPreset(s,'highTops')
  assert.equal(s.wardrobe.items.filter(i=>i.visible).length,1)
  const first=addGarment(s.wardrobe,'projectProp',{geometry:prop()})
  addGarment(s.wardrobe,'projectProp',{geometry:prop()})
  assert.ok(first.visible)
  assert.deepEqual(roundtrip(s.wardrobe),s.wardrobe)
})

function synthetic(){
  const jointNames=['foot_l','ball_l','foot_r','ball_r','head']
  const positions=[],joints=[],triangles=[]
  for(const sign of [1,-1]){
    joints.push(sign*.125,.077,0,sign*.125,.04,.122)
    const start=positions.length/3
    for(const [x,y,z] of [[-.0455,0,.12],[.0455,0,.12],[0,.04,-.045],[0,.012,.176]])
      positions.push((.125+x)*sign,y,z)
    for(const [a,b,c] of [[0,1,2],[1,0,3],[2,1,3],[0,2,3]])triangles.push(start+a,start+b,start+c)
  }
  joints.push(0,1.55,0)
  return {
    body:{jointNames,triangles:Uint32Array.from(triangles)},
    frame:{positions:Float32Array.from(positions),stature:169,joints:Float32Array.from(joints),
      rotations:Float32Array.from(jointNames.flatMap(()=>[0,0,0,1]))}
  }
}

test('one left last creates a mirrored pair with aligned heels, independent refits and mapped material groups',()=>{
  const {body,frame}=synthetic()
  const geometry={...shoes(),parts:[trim()]}
  const item=createGarment('projectShoes',{geometry})
  const cut=cutPanels(body,frame,item)
  assert.deepEqual(cut.groups.map(g=>g.name),['upper','lining','sole','heel','detail'])
  const n=cut.positions.length/2
  for(let i=0;i<n;i+=3){
    approx(cut.positions[i],-cut.positions[i+n])
    approx(cut.positions[i+1],cut.positions[i+n+1])
    approx(cut.positions[i+2],cut.positions[i+n+2])
  }
  const left=cut.positions.slice(0,n)
  const minY=name=>Math.min(...cut.regions.map((region,i)=>region===name?cut.positions[i*3+1]:Infinity))
  approx(minY('sole'),-.009)
  approx(minY('heel'),-.009)
  approx(Math.max(...left.filter((_,i)=>i%3===2)),.195)
  assert.equal(cut.indices.length%3,0)
  assert.ok(cut.indices.every(i=>i<cut.positions.length/3))
  assert.equal(new Set(cut.indices).size,cut.positions.length/3)
  for(const g of cut.groups)for(let i=0;i<g.count/2;i+=3){
    const id=g.start+i,other=id+g.count/2
    assert.deepEqual([0,1,2].map(k=>cut.indices[id+k]+n/3),[0,2,1].map(k=>cut.indices[other+k]))
  }
  const frame2=structuredClone(frame)
  frame2.positions[3*3+2]=.2112
  const other=cutPanels(body,frame2,item)
  assert.deepEqual(cut.indices,other.indices)
  assert.deepEqual(cut.positions.slice(n),other.positions.slice(n))
  approx(Math.max(...other.positions.slice(0,n).filter((_,i)=>i%3===2)),.234)
  const refit=refitStretch(body,frame2,item)
  assert.deepEqual(refit.positions,other.positions)
  assert.ok(refit.base.every(Number.isFinite))
  assert.equal(refit.occlusion.length,other.regions.length)
  editRegion(item,'whole','fit','length',110)
  const longer=cutPanels(body,frame,item)
  approx(Math.max(...longer.positions.filter((_,i)=>i%3===2)),.2145)
})

test('object and shoe points follow their assigned joint and preserve rigid distances',()=>{
  const {body,frame}=synthetic()
  const next=structuredClone(frame)
  const angle=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/2)
  angle.toArray(next.rotations,4*4)
  next.joints[12]=.02
  const item=createGarment('projectProp',{geometry:prop()})
  const cut=cutPanels(body,frame,item)
  const posed=cut.positions.slice()
  poseProjectGeometry(cut,frame,next,body,posed,item)
  approx(posed[0],.02)
  approx(posed[3],.02)
  approx(posed[4],1.562)
  approx(posed[6],.01)
  approx(cut.uv[2],.012)
  const pair=createGarment('projectShoes',{geometry:shoes()})
  const both=cutPanels(body,frame,pair),moved=both.positions.slice()
  next.joints[1]+=.125
  poseProjectGeometry(both,frame,next,body,moved,pair)
  const half=moved.length/2
  assert.deepEqual(moved.slice(half),both.positions.slice(half))
  for(let i=1;i<half;i+=3)approx(moved[i]-both.positions[i],.125)
})

test('reject malformed, unbounded and unsupported mesh recipes before changing an outfit',()=>{
  const invalid=[
    undefined,{}, {...prop(),anchor:'other'}, {...prop(),version:3},{...prop(),parts:[]},
    {...prop(),parts:Array(25).fill(trim())},
    ...[{region:'__proto__'},{region:'whole'},{indices:[0,1,3]},{indices:[0,0,0]},
      {positions:Array(120003).fill(1)},{positions:[0,0,0,0,1,0,0,0,NaN]},
      {positions:[0,0,0,0,1,0,0,0,5000]},{uv:[1,2]}].map(v=>({...prop(),parts:[{...trim(),...v}]}))
  ]
  for(const geometry of invalid){
    const s={look:{}}
    addGarmentPreset(s,'boots')
    assert.throws(()=>addGarment(s.wardrobe,'projectProp',{geometry}))
    assert.equal(s.wardrobe.items.length,1)
    assert.equal(s.wardrobe.items[0].visible,true)
  }
  for(const change of [s=>s.closed='yes',s=>s.shoe.sections.reverse(),s=>s.shoe.sections[0][3]=1,
    s=>s.shoe.sections[2][3]=99,s=>s.shoe.heel.taper=0,s=>s.shoe.heel.bottom=-1]){
    const geometry=shoes()
    change(geometry)
    assert.throws(()=>createGarment('projectShoes',{geometry}))
  }
  const extra={...prop(),script:'untrusted',parts:[{...trim(),url:'https://example.invalid/file'}]}
  assert.deepEqual(createGarment('projectProp',{geometry:extra}).geometry,prop())
})

async function syntheticRig(){
  const {body,frame}=synthetic()
  body.jointNames.push('hand_l','upperarm_l')
  frame.joints=Float32Array.from([...frame.joints,.7,1,0,.2,1,0])
  // Skin each patch to an independent neutral root. Supply the rig names
  // used by the real fitting poser without requiring a character package.
  const {templates,templateRotations}=await import('../../src/posing/templates.js')
  const channels=Object.values(templates).flatMap(t=>Object.keys(templateRotations(t)))
  body.jointNames=[...new Set([...body.jointNames,'patchA','patchB',...channels])]
  while(body.jointNames.length<342)body.jointNames.push('joint'+body.jointNames.length)
  body.parents=body.jointNames.map(()=>-1)
  body.anchor=frame.restPositions=frame.positions
  const joints=new Float32Array(3*body.jointNames.length)
  joints.set(frame.joints)
  frame.joints=joints
  frame.rotations=Float32Array.from(body.jointNames.flatMap(()=>[0,0,0,1]))
  frame.rest={positions:frame.positions,joints,rotations:frame.rotations}
  frame.skin={offsets:[0,1,2,3,4,5,6,7,8],jointIds:[7,7,7,7,8,8,8,8],weights:Array(8).fill(1)}
  return {body,frame}
}

test('a rigid project prop keeps its joint rotation when reopened in a spread-arm pose',async()=>{
  const {createTailored}=await import('../../src/clothing/tailored.js')
  const {body,frame}=await syntheticRig()
  const geometry={...prop(),rigid:{offset:[2,4,-3],rotation:[12,-20,30]}}
  const item=createGarment('projectProp',{geometry})
  const layer=createTailored(body,item)
  layer.update(frame,item,0)
  const before=layer.positions.slice()
  const posed={...frame,rotations:frame.rotations.slice()}
  new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.9).toArray(posed.rotations,4*body.jointNames.indexOf('head'))
  layer.update(posed,item,0)
  assert.notDeepEqual(layer.positions,before)
  const [saved]=roundtrip({items:[item],selected:item.id}).items
  const reopened=createTailored(body,saved)
  reopened.update(posed,saved,0)
  assert.deepEqual(reopened.positions,layer.positions)
  reopened.dispose()
  layer.dispose()
})

test('a project garment binds independently to two moving surfaces after reopening',async()=>{
  const {createTailored}=await import('../../src/clothing/tailored.js')
  const {body,frame}=await syntheticRig()
  const {joints}=frame
  const geometry={version:1,parts:[{region:'fabric',positions:[125,70,0,-125,70,0,125,80,15],indices:[0,1,2]}]}
  assert.throws(()=>createGarment('projectGarment',{geometry:{...geometry,anchor:'head'}}),/anchor/)
  const original=createGarment('projectGarment',{geometry,baseCoverage:'both'})
  const [item]=roundtrip({items:[original],selected:original.id}).items
  assert.deepEqual(item,original)
  assert.equal(underLayer({},[item]).meshTop,true)
  const layer=createTailored(body,item,{identity:()=>frame})
  layer.update(frame,item,0)
  approx(layer.positions[0],.125)
  approx(layer.positions[3],-.125)
  for(const delta of [.1,-.03,0]){
    const pose=structuredClone(frame)
    for(let i=1;i<12;i+=3)pose.positions[i]+=delta
    layer.update(pose,item,0)
    approx(layer.positions[1],.07+delta)
    approx(layer.positions[4],.07)
    approx(layer.positions[7],.08+delta)
  }
  const translated={...frame,positions:frame.positions.slice(),joints:joints.slice()}
  for(const array of [translated.positions,translated.joints])
    for(let i=2;i<array.length;i+=3)array[i]+=.2
  layer.update(translated,item,0)
  const fresh=createTailored(body,item)
  fresh.update(translated,item,0)
  approx(layer.positions[2],.2)
  assert.deepEqual(fresh.positions,layer.positions)
  fresh.dispose()
  layer.dispose()
})

test('rigid suit hardware remains importable and mislabeled garments leave the outfit alone',()=>{
  const wardrobe={items:[]}
  const buttons=addGarment(wardrobe,'projectProp',{geometry:prop(),name:'Suit buttons'})
  assert.throws(()=>addGarment(wardrobe,'projectProp',{geometry:prop(),name:'Tailored suit'}),/projectGarment/)
  assert.deepEqual(wardrobe.items,[buttons])
})
