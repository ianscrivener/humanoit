import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {Quaternion,Vector3} from 'three'
// Public synthetic fixture; no private body/solver packages are necessary.
registerHooks({load(url,context,next){
 if(url.endsWith('/src/epic/tables.js'))return {format:'module',shortCircuit:true,source:'export default {}'}
 if(url.endsWith('/src/posing/solver-data.js'))return {format:'module',shortCircuit:true,source:'export const drivers=[],twists={},count=0,rows=[],columns=[],basis=[],packed=null,predictor=null'}
 return next(url,context)
}})
const {cutPanels,refitStretch}=await import('../../src/clothing/stretch-fit.js')
const {createTailored}=await import('../../src/clothing/tailored.js')
const {poseProjectGeometry,rigidClearance,rigidClearanceMessage}=await import('../../src/clothing/project-geometry.js')
const {createGarment,normalizeWardrobe,packWardrobe}=await import('../../src/clothing/wardrobe.js')
const approx=(a,b,tol=1e-6)=>assert.ok(Math.abs(a-b)<tol,a+' ? '+b)
const roundtrip=wardrobe=>normalizeWardrobe(JSON.parse(JSON.stringify(packWardrobe(wardrobe))))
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

test('opt-in rigid parts preserve all source edges and placement through archive and pose',()=>{
  const {body,frame}=synthetic()
  const source={region:'sole',positions:[0,-4,0,24,8,0,0,11,32,-7,6,-10],indices:[0,1,2,0,2,3,0,3,1,1,3,2]}
  const rigid={offset:[2,4,-3],rotation:[12,-20,30]}
  for(const type of ['projectProp','projectShoes']){
    const geometry={version:1,parts:[source],...(type==='projectProp'?{anchor:'head'}:{closed:false})}
    const control=createGarment(type,{geometry}),baseline=cutPanels(body,frame,control)
    const item=createGarment(type,{geometry:{...geometry,rigid}})
    const saved=roundtrip({items:[item],selected:item.id}).items[0]
    assert.deepEqual(saved.geometry,item.geometry)
    assert.deepEqual(roundtrip({items:[control],selected:control.id}).items[0].geometry,control.geometry)
    const cut=cutPanels(body,frame,saved),next=structuredClone(frame),posed=cut.positions.slice()
    new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.5).toArray(next.rotations,(type==='projectProp'?4:0)*4)
    poseProjectGeometry(cut,frame,next,body,posed,saved)
    const distance=(arr,a,b)=>new Vector3().fromArray(arr,3*a).distanceTo(new Vector3().fromArray(arr,3*b))
    for(const points of [cut.positions,posed])for(let side=0;side<points.length/12;side++)
      for(let a=0;a<4;a++)for(let b=a+1;b<4;b++)
        approx(distance(points,4*side+a,4*side+b),distance(source.positions,a,b)*.001)
    assert.deepEqual(cutPanels(body,frame,control).positions,baseline.positions)
    const worker=refitStretch(body,frame,saved)
    assert.deepEqual(worker.base,worker.positions)
  }
})
test('rigid prop dimensions use only explicit scale on shorter and taller wearers',()=>{
  const {body,frame}=synthetic()
  const part={region:'buckle',positions:[0,0,0,40,0,0,0,30,0],indices:[0,1,2]}
  const geometry={version:1,anchor:'head',parts:[part]}
  const rigid={offset:[6,-3,11],rotation:[13,24,-17]}
  for(const stature of [152,188])for(const scale of [100,125]){
    const wearer={...frame,stature},regions={whole:{fit:{scale,turn:19}}}
    const legacy=createGarment('projectProp',{geometry,regions})
    const item=createGarment('projectProp',{geometry:{...geometry,rigid},regions})
    const restored=roundtrip({items:[item],selected:item.id}).items[0]
    const edge=prop=>{
      const p=cutPanels(body,wearer,prop).positions
      return new Vector3().fromArray(p,3).distanceTo(new Vector3().fromArray(p,6))
    }
    approx(edge(legacy),.05*scale/100*stature/169)
    approx(edge(restored),.05*scale/100)
  }
})

test('rigid clearance reports intersecting and clear regions without deforming the mesh',async()=>{
  const {bodyColliders}=await import('../../src/clothing/cloth-contact.js')
  const triangles=Uint32Array.from([0,1,2])
  const frame={positions:Float32Array.from([-1,0,-1,0,0,1,1,0,-1])}
  const tree=bodyColliders({triangles},frame)[0].tree
  const points=Float32Array.from([0,-.004,0,.1,.003,0])
  const original=points.slice()
  const warnings=rigidClearance(tree,points,['buckle','clear sole'])
  assert.equal(warnings.length,1)
  assert.equal(warnings[0].region,'buckle')
  approx(warnings[0].gap,-.004)
  assert.deepEqual(points,original)
  assert.deepEqual(rigidClearance(tree,Float32Array.from([0,.003,0]),['clear']),[])
})

test('rigid clearance samples edge midpoints and face centres even when every vertex clears',async()=>{
  const {bodyColliders}=await import('../../src/clothing/cloth-contact.js')
  // A small flat-topped bump under a broad rigid trim triangle.
  const axis=[-.07,-.012,-.005,.005,.012,.07],n=axis.length,points=[],faces=[]
  for(const z of axis)for(const x of axis){
    const i=points.length/3
    points.push(x,Math.max(Math.abs(x),Math.abs(z))<=.005?.007:0,z)
    if(i>=n&&i%n)faces.push(i-n-1,i-1,i-n,i-n,i-1,i)
  }
  const tree=bodyColliders({triangles:Uint32Array.from(faces)},{positions:Float32Array.from(points)})[0].tree
  const indices=Uint32Array.of(0,1,2)
  for(const [region,z] of [['edge',0],['centre',-.03]]){
    const p=Float32Array.of(-.05,.003,z,.05,.003,z,0,.003,.06),before=p.slice()
    const regions=[region,region,region]
    assert.deepEqual(rigidClearance(tree,p,regions),[])
    const issues=rigidClearance(tree,p,regions,.002,indices)
    assert.equal(issues.length,1)
    assert.equal(issues[0].region,region)
    approx(issues[0].gap,-.004)
    assert.deepEqual(p,before)
    for(let i=1;i<p.length;i+=3)p[i]+=.01
    assert.deepEqual(rigidClearance(tree,p,regions,.002,indices),[])
  }
})

test('clearance names the intersected region on both mirrored multi-part shoes after reopen',async()=>{
  const {bodyColliders}=await import('../../src/clothing/cloth-contact.js')
  const {body,frame}=synthetic()
  const part=(region,y)=>({region,positions:[-50,y,0,50,y,0,0,y,60],indices:[0,1,2]})
  const geometry={version:1,closed:false,rigid:{offset:[0,0,0],rotation:[0,0,0]},
    parts:[part('lining',16),part('sole',3)]}
  const shoes=createGarment('projectShoes',{name:'Court shoes',geometry})
  const saved=roundtrip({items:[shoes],selected:shoes.id}).items[0]
  const {positions,regions,indices}=cutPanels(body,frame,saved)
  assert.equal(indices.length,12)
  // Triangles are local to one part. A midpoint has an unambiguous region
  // even when adjacent parts overlap in plan, independent of winding.
  const facesByRegion=[]
  for(let t=0;t<indices.length;t+=3){
    const names=Array.from(indices.slice(t,t+3),i=>regions[i])
    assert.deepEqual(names,Array(3).fill(names[0]))
    facesByRegion.push(names[0])
  }
  assert.deepEqual(facesByRegion.sort(),['lining','lining','sole','sole'])
  const before=positions.slice()
  for(const side of [-1,1]){
    const points=[],faces=[],axis=[-.07,-.012,-.005,.005,.012,.07],n=axis.length
    for(const z of axis)for(const x of axis){
      const i=points.length/3
      points.push(side*.125+x,Math.max(Math.abs(x),Math.abs(z))<=.005?.007:0,z)
      if(i>=n&&i%n)faces.push(i-n-1,i-1,i-n,i-n,i-1,i)
    }
    const tree=bodyColliders({triangles:Uint32Array.from(faces)},{positions:Float32Array.from(points)})[0].tree
    assert.deepEqual(rigidClearance(tree,positions,regions),[])
    const issues=rigidClearance(tree,positions,regions,.002,indices)
    assert.deepEqual(issues.map(i=>i.region),['sole'])
    approx(issues[0].gap,-.004)
    assert.match(rigidClearanceMessage(saved.name,issues),/Court shoes - sole \(-4 mm gap\)/)
    assert.deepEqual(positions,before)
  }
})

test('mirrored footwear keeps triangle orientation and default cut unchanged',()=>{
 const {body,frame}=synthetic()
 const geometry={version:1,closed:false,parts:[{region:'sole',positions:[0,0,0,20,0,0,0,0,40],indices:[0,1,2]}]}
 const normal=createGarment('projectShoes',{geometry})
 const baseline=cutPanels(body,frame,normal)
 const restored=roundtrip({items:[normal],selected:normal.id}).items[0]
 assert.deepEqual(cutPanels(body,frame,restored).positions,baseline.positions)
 const item=createGarment('projectShoes',{geometry:{...geometry,rigid:{offset:[0,0,0],rotation:[0,0,0]}}})
 const cut=cutPanels(body,frame,item)
 assert.deepEqual(Array.from(cut.indices),[0,1,2,3,5,4])
 const n=(a,b,c)=>new Vector3().fromArray(cut.positions,b*3).sub(new Vector3().fromArray(cut.positions,a*3)).cross(new Vector3().fromArray(cut.positions,c*3).sub(new Vector3().fromArray(cut.positions,a*3))).normalize()
 approx(n(0,1,2).y,n(3,5,4).y)
})

test('running tailored fitter names intersection and rejects deformation, preserves reopened part',()=>{
 const {body,frame}=synthetic()
 body.jointNames.push('hand_l','upperarm_l')
 frame.joints=Float32Array.from([...frame.joints,.7,1,0,.2,1,0])
 frame.rotations=Float32Array.from(body.jointNames.flatMap(()=>[0,0,0,1]))
 frame.restPositions=frame.positions
 // Use a flat +Y normal surface at the head's joint height.
 frame.positions=Float32Array.from([-1,1.55,-1,0,1.55,1,1,1.55,-1])
 body.triangles=Uint32Array.from([0,1,2])
 frame.restPositions=frame.positions
 const geometry={version:1,anchor:'head',parts:[{region:'buckle',positions:[0,-4,0,24,8,0,0,11,32,-7,6,-10],indices:[0,1,2,0,2,3,0,3,1,1,3,2]}]}
 const rigid={offset:[0,0,0],rotation:[0,0,0]}
 const item=createGarment('projectProp',{geometry:{...geometry,rigid}})
 const layer=createTailored(body,item,{identity:()=>frame})
 layer.update(frame,item,0)
 const before=layer.positions.slice()
 assert.equal(layer.diagnostics().rigidClearance[0].region,'buckle')
 assert.match(rigidClearanceMessage('Rigid belt',layer.diagnostics().rigidClearance),/Rigid belt.*buckle.*-4 mm/)
 approx(layer.diagnostics().rigidClearance[0].gap,-.004)
 assert.equal(layer.pull(0,[0,2,0]),false)
 assert.equal(layer.pin(0,true),false)
 layer.update(frame,item,0)
 assert.deepEqual(layer.positions,before)
 const saved=roundtrip({items:[item],selected:item.id}).items[0]
 const reopened=createTailored(body,saved,{identity:()=>frame})
 reopened.update(frame,saved,0)
 assert.deepEqual(reopened.positions,before)
 const adjusted=createGarment('projectProp',{geometry:{...geometry,rigid:{...rigid,offset:[0,10,0]}}})
 reopened.update(frame,adjusted,0)
 assert.deepEqual(reopened.diagnostics().rigidClearance,[])
 const control=createGarment('projectProp',{geometry})
 const normal=createTailored(body,control,{identity:()=>frame})
 normal.update(frame,control,0)
 approx(normal.positions[1],1.552)
 assert.ok(normal.positions[1]>before[1])
 layer.dispose();reopened.dispose();normal.dispose()
})

test('default unmarked footwear still independently refits length on each foot',()=>{
 const {body,frame}=synthetic()
 const geometry={version:1,parts:[{region:'sole',positions:[0,0,0,20,0,0,0,0,176],indices:[0,1,2]}]}
 const item=createGarment('projectShoes',{geometry})
 const normal=cutPanels(body,frame,item)
 approx(normal.positions[8],.176)
 const changed=structuredClone(frame)
 changed.positions[11]=.2112
 const fit=cutPanels(body,changed,item)
 approx(fit.positions[8],.2112)
 approx(fit.positions[17],normal.positions[17])
 const rigid=createGarment('projectShoes',{geometry:{...geometry,rigid:{offset:[0,0,0],rotation:[0,0,0]}}})
 const fixed=cutPanels(body,changed,rigid)
 approx(fixed.positions[8],.176)
})

for(const [type,ids] of [['projectProp',[4]],['projectShoes',[0,2]]])test('running rigid fitter follows anchor-only transforms: '+type,()=>{
  const {body,frame}=synthetic()
  body.jointNames.push('hand_l','upperarm_l')
  frame.joints=Float32Array.from([...frame.joints,.7,1,0,.2,1,0])
  frame.rotations=Float32Array.from(body.jointNames.flatMap(()=>[0,0,0,1]))
  frame.restPositions=frame.positions
  const source={region:'buckle',positions:[0,0,0,24,8,0,0,11,32,-7,6,-10],indices:[0,1,2,0,2,3,0,3,1,1,3,2]}
  const rigid={offset:[2,4,-3],rotation:[12,-20,30]}
  const item=createGarment(type,{geometry:{version:1,parts:[source],rigid,
    ...(type==='projectProp'?{anchor:'head'}:{closed:false})}})
  const layer=createTailored(body,item,{identity:()=>frame})
  layer.update(frame,item,0)
  const before=layer.positions.slice()
  const next={...frame,rotations:frame.rotations.slice(),joints:frame.joints.slice()}
  const expected=before.slice(),n=before.length/ids.length
  for(const [side,id] of ids.entries()){
    const q=new Quaternion().setFromAxisAngle(new Vector3(0,0,1),side?-.72:.9)
    q.toArray(next.rotations,id*4)
    const centre=new Vector3().fromArray(frame.joints,id*3)
    for(let i=side*n;i<(side+1)*n;i+=3)
      new Vector3().fromArray(before,i).sub(centre).applyQuaternion(q).add(centre).toArray(expected,i)
  }
  // Identical body surface samples and joint centres; only anchor rotation changes.
  assert.strictEqual(next.positions,frame.positions)
  assert.deepEqual(next.joints,frame.joints)
  assert.ok(expected.some((v,i)=>Math.abs(v-before[i])>.01))
  layer.update(next,item,0)
  for(let i=0;i<expected.length;i++)approx(layer.positions[i],expected[i])
  const rotated=layer.positions.slice()
  layer.update(next,item,0)
  assert.deepEqual(layer.positions,rotated)
  // Solver arrays can be reused in place: an anchor centre alone must also invalidate.
  for(const [side,id] of ids.entries()){
    next.joints[id*3]+=(side?-.012:.016)
    for(let i=side*n;i<(side+1)*n;i+=3)expected[i]+=(side?-.012:.016)
  }
  layer.update(next,item,0)
  for(let i=0;i<expected.length;i++)approx(layer.positions[i],expected[i])
  // Reuse the rotation storage too; clearing only the changed quaternion
  // must restore the authored pose while preserving the translated anchor.
  for(const [side,id] of ids.entries()){
    next.rotations.set(frame.rotations.slice(id*4,id*4+4),id*4)
    for(let i=side*n;i<(side+1)*n;i+=3){
      expected.set(before.slice(i,i+3),i)
      expected[i]+=(side?-.012:.016)
    }
  }
  layer.update(next,item,0)
  for(let i=0;i<expected.length;i++)approx(layer.positions[i],expected[i])
  layer.update(frame,item,0)
  assert.deepEqual(layer.positions,before)
  layer.dispose()
})
