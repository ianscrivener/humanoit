// A garment which moves by its own bone weights. Everything here is synthetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {Matrix3,Quaternion,Vector3} from 'three'
import {fixture as toes} from '../extremities/toe-fixture.mjs'

// Stand in for the generated tables and the body poser, which need the private
// character pack.
const hooks=registerHooks({load(url,ctx,next){
  const source=url.endsWith('/epic/tables.js')?'export default {textiles:[]}':
    url.endsWith('/posing/index.js')?'export const createPoser=()=>()=>{throw Error("No poser")}':null
  return source===null?next(url,ctx):{format:'module',shortCircuit:true,source}
}})
const {ownSkin,readSkin,seamNormals}=await import('../../src/clothing/own-skin.js')
const {readProjectGeometry}=await import('../../src/clothing/project-geometry.js')
const {createTailored}=await import('../../src/clothing/tailored.js')
const {addGarment,createGarment,createWardrobe,duplicateGarment,normalizeWardrobe,packWardrobe}=
  await import('../../src/clothing/wardrobe.js')
const {airToes}=await import('../../src/dynamics/air-toes.js')
const {previewDecoder}=await import('../../src/motion/preview-decode.js')
const {openPreview}=await import('../../src/motion/preview-cache.js')
const {createToeRelax,manualSprings}=await import('../../src/extremities/relax.js')
const {footLift}=await import('../../src/app/foot-lift.js')
const {createDynamics}=await import('../../src/dynamics/engine.js')
hooks.deregister()

const tolerance=1e-5 // 0.01 mm
const base64=array=>Buffer.from(array.buffer).toString('base64')
const identity=n=>Float32Array.from({length:4*n},(_,i)=>i%4===3?1:0)
const vector=(a,i)=>new Vector3().fromArray(a,3*i)
const quat=(a,i)=>new Quaternion().fromArray(a,4*i)

// A record with the same number of influences for every vertex.
function record(joints,bindJoints,rows,extra={}){
  const influences=Math.max(...rows.map(row=>row.length))
  const ids=new Uint16Array(rows.length*influences),weights=new Uint16Array(ids.length)
  rows.forEach((row,i)=>row.forEach(([joint,weight],k)=>{
    ids[i*influences+k]=joint;weights[i*influences+k]=Math.round(weight*65535)
  }))
  return {version:1,joints,bindJoints,influences,indices:base64(ids),weights:base64(weights),...extra}
}
const rigidRows=n=>Array.from({length:n},(_,j)=>[[j,1]])

// Scale and shear, different for each joint.
const stretch=k=>new Matrix3().set(1.2+.03*k,.15,0, 0,.85,.05*k, .02,0,1.1)
// Row-major 3x4 skin matrices taking rest points about each rest joint.
function skinned(restJoints,joints,rotations,restRotations){
  const count=joints.length/3,palette=new Float64Array(12*count),matrices=[]
  for(let j=0;j<count;j++){
    const turn=quat(rotations,j).multiply(quat(restRotations,j).invert())
    const x=new Vector3(1,0,0).applyQuaternion(turn),y=new Vector3(0,1,0).applyQuaternion(turn),
      z=new Vector3(0,0,1).applyQuaternion(turn)
    const m=new Matrix3().set(x.x,y.x,z.x, x.y,y.y,z.y, x.z,y.z,z.z).multiply(stretch(j%5))
    const t=vector(joints,j).sub(vector(restJoints,j).applyMatrix3(m)),e=m.elements
    palette.set([e[0],e[3],e[6],t.x, e[1],e[4],e[7],t.y, e[2],e[5],e[8],t.z],12*j)
    matrices.push(m)
  }
  return {palette,matrices}
}
// Direct skinning of one bound point by one joint.
const direct=(x,bind,matrix,joint)=>x.clone().sub(bind).applyMatrix3(matrix).add(joint)
// The rigid turn a later stage gave that joint.
const turned=(p,source,frame,j)=>p.clone().sub(vector(source.joints,j))
  .applyQuaternion(quat(frame.rotations,j).multiply(quat(source.rotations,j).invert())).add(vector(frame.joints,j))
const close=(out,i,expected,label)=>assert.ok(vector(out,i).distanceTo(expected)<tolerance,
  label+' '+vector(out,i).distanceTo(expected))
const move=(body,skin,frame,points)=>ownSkin(body,skin)(frame,points,new Float32Array(points.length))

test('scaled and sheared joints match direct skinning, and the bind pose returns the stored points',()=>{
  const names=['root','a','b'],body={jointNames:names}
  const restJoints=Float32Array.from([0,0,0, 0,1,0, .2,1.3,0])
  const points=Float32Array.from([.05,1,.02, .25,1.3,.02, .1,1.15,-.03])
  const skin=readSkin(record(names,Array.from(restJoints),[[[1,1]],[[2,1]],[[1,.25],[2,.75]]]),3)
  const rotations=identity(3),joints=restJoints.slice()
  new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.7).toArray(rotations,8)
  joints.set([.31,1.21,.04],6)
  const {palette,matrices}=skinned(restJoints,joints,rotations,identity(3))
  const out=move(body,skin,{joints,rotations,skinMatrices:palette},points)
  const at=(i,j)=>direct(vector(points,i),vector(restJoints,j),matrices[j],vector(joints,j))
  close(out,0,at(0,1),'a')
  close(out,1,at(1,2),'b')
  close(out,2,at(2,1).multiplyScalar(.25).addScaledVector(at(2,2),.75),'blend')
  const still=move(body,skin,{joints:restJoints,rotations:identity(3),restRotations:identity(3),skinMatrices:null},points)
  for(let i=0;i<3;i++)close(still,i,vector(points,i),'still')
})

// A minimal two-legged character with one vertex on every joint.
function character(){
  const jointNames=['root','pelvis','spine_01','head'],parents=[-1,0,1,2]
  // The root sits above the soles, out of the reach of sole contact.
  const joints=[0,.5,0, 0,.91,0, 0,1,0, 0,1.6,0]
  for(const side of ['l','r']){
    const x=side==='l'?.1:-.1
    const add=(name,parent,y,z,dx=0)=>{
      parents.push(jointNames.indexOf(parent))
      jointNames.push(name+'_'+side)
      joints.push(x+dx,y,z)
    }
    add('thigh','pelvis',.91,0)
    add('calf','thigh_'+side,.48,.01)
    add('foot','calf_'+side,.08,0)
    add('ball','foot_'+side,.03,.12)
    for(const [d,toe] of ['bigtoe','indextoe','middletoe','ringtoe','littletoe'].entries())
      add(toe+'_01','ball_'+side,.02,.16,.012*d*(side==='l'?1:-1))
  }
  const count=jointNames.length,rest=Float32Array.from(joints)
  const positions=Float32Array.from(joints,(v,i)=>i%3===1?v+.005:i%3===2?v+.01:v)
  const skin={jointIds:jointNames.map((_,i)=>i),weights:jointNames.map(()=>1),offsets:Array.from({length:count+1},(_,i)=>i)}
  const zero=()=>new Float32Array(count),rotations=identity(count)
  const body={jointNames,parents,anchor:positions.slice(),triangles:Uint32Array.from([0,1,2]),
    regions:{thigh:zero(),calf:zero(),gluteus:zero(),bicep:zero()}}
  const model={positions,joints:rest,rotations,normals:new Float32Array(positions.length),skin,
    restPositions:positions.slice(),restJoints:rest.slice(),restRotations:rotations.slice(),
    rest:{positions:positions.slice(),joints:rest.slice(),rotations:rotations.slice()}}
  return {body,model}
}
// The same character posed by scaled, sheared and turned joints.
function posed({body,model},turns){
  const rotations=model.rotations.slice(),joints=model.joints.slice(),positions=model.positions.slice()
  for(const [name,angle] of turns)
    new Quaternion().setFromAxisAngle(new Vector3(1,0,.3).normalize(),angle).toArray(rotations,4*body.jointNames.indexOf(name))
  const {palette,matrices}=skinned(model.restJoints,joints,rotations,model.restRotations)
  for(let j=0;j<body.jointNames.length;j++)
    direct(vector(model.restPositions,j),vector(model.restJoints,j),matrices[j],vector(joints,j)).toArray(positions,3*j)
  return {...model,positions,joints,rotations,skinMatrices:palette}
}
// A garment point on each body vertex must stay on it.
function follows({body,model},frame){
  const {jointNames}=body
  const skin=readSkin(record(jointNames,Array.from(model.restJoints),rigidRows(jointNames.length)),jointNames.length)
  const out=move(body,skin,frame,model.restPositions)
  for(let j=0;j<jointNames.length;j++)close(out,j,vector(frame.positions,j),jointNames[j])
}

test('a Dynamics frame keeps the source matrices, their scale and the floor shift',()=>{
  const set=character(),source={...posed(set,[['head',.4],['spine_01',-.2]]),planted:true}
  const sim=createDynamics(set.body,set.model)
  const frame=sim.step(source,{self:false,softness:0,weight:200,lateral:40})
  assert.equal(frame.skinMatrices,null)
  assert.equal(frame.posed,source)
  follows(set,frame)
  assert.ok(vector(frame.positions,1).distanceTo(vector(source.positions,1))>.001)
  // A second stage keeps the first source, and the bind pose has none.
  assert.equal(createDynamics(set.body,set.model).step(frame,{self:false,softness:0}).posed,source)
  assert.equal(sim.step(set.model,{self:false,softness:0}).posed,undefined)
})

test('toe relaxation turns the skinned joints and keeps their scale',()=>{
  const {body,model}=toes()
  const {palette,matrices}=skinned(model.restJoints,model.joints,model.rotations,model.restRotations)
  const source={...model,skinMatrices:palette}
  const relaxed=createToeRelax(body,model)(source,'left',1)
  assert.equal(relaxed.skinMatrices,null)
  const n=body.jointNames.length
  const bound=Float32Array.from(body.jointNames.flatMap((_,j)=>vector(model.restJoints,j).add(new Vector3(.01,.005,.002)).toArray()))
  const skin=readSkin(record(body.jointNames,Array.from(model.restJoints),rigidRows(n)),n)
  const out=move(body,skin,{...relaxed,posed:source},bound)
  for(let j=0;j<n;j++){
    const before=direct(vector(bound,j),vector(model.restJoints,j),matrices[j],vector(source.joints,j))
    close(out,j,turned(before,source,relaxed,j),body.jointNames[j])
  }
  assert.ok(body.jointNames.some((_,j)=>quat(relaxed.rotations,j).angleTo(quat(source.rotations,j))>.05))
})

test('toe springs turn the skin matrices of the joints they bend',()=>{
  const {body,model}=toes()
  body.anchor=model.positions.slice()
  body.jointNames.push('foot_l','foot_r')
  // The pads stand on the floor, so that the base of each toe bends too.
  model.joints=Float32Array.from([...model.joints,.02,.06,0,-.02,.06,0])
  const shift=model.positions[13]
  for(const a of [model.positions,model.joints])for(let j=1;j<a.length;j+=3)a[j]-=shift
  const rest={positions:model.positions.slice(),joints:model.joints.slice(),rotations:model.rotations.slice()}
  // The whole character turned about the vertical and moved aside.
  const n=body.jointNames.length,turn=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),.6)
  const shown=p=>p.applyQuaternion(turn).add(new Vector3(.2,0,.1))
  for(const a of [model.positions,model.joints])
    for(let i=0;i<a.length/3;i++)shown(vector(a,i)).toArray(a,3*i)
  for(let j=0;j<n-2;j++)turn.clone().multiply(quat(rest.rotations,j)).toArray(model.rotations,4*j)
  const x=shown(new Vector3(1,0,0)).sub(shown(new Vector3())),z=shown(new Vector3(0,0,1)).sub(shown(new Vector3()))
  const t=shown(new Vector3())
  const matrices=new Float64Array(12*n)
  for(let j=0;j<n;j++)matrices.set([x.x,0,z.x,t.x, x.y,1,z.y,t.y, x.z,0,z.z,t.z],12*j)
  const source={...model,skinMatrices:matrices,localTRS:null}
  const out={...source,positions:model.positions.slice(),rotations:model.rotations.slice(),
    joints:model.joints.slice(),skinMatrices:matrices.slice()}
  const sprung=manualSprings(body)(out,rest,{left:{toeSpring:100},right:{}})
  const names=body.jointNames
  assert.ok(names.filter((_,j)=>quat(sprung.rotations,j).angleTo(quat(source.rotations,j))>.004).length>5)
  // A matrix still takes its rest joint to the joint.
  for(let j=0;j<n;j++){
    const m=sprung.skinMatrices,p=vector(rest.joints,j)
    const at=new Vector3(...[0,1,2].map(r=>m[12*j+4*r]*p.x+m[12*j+4*r+1]*p.y+m[12*j+4*r+2]*p.z+m[12*j+4*r+3]))
    assert.ok(at.distanceTo(vector(sprung.joints,j))<tolerance,names[j]+' '+at.distanceTo(vector(sprung.joints,j)))
  }
  // The garment turns with the joint, as it does from a frame without matrices.
  // The two feet of the fixture have no rotations, so the cloth takes the toes.
  const toed=names.slice(0,-2),m=toed.length
  const skin=readSkin(record(toed,Array.from(rest.joints.subarray(0,3*m)),rigidRows(m)),m)
  const bound=Float32Array.from(toed.flatMap((_,j)=>vector(rest.joints,j).add(new Vector3(.1,.05,.02)).toArray()))
  const own=move(body,skin,sprung,bound)
  const expected=move(body,skin,{...sprung,skinMatrices:null,posed:source},bound)
  for(let j=0;j<m;j++)close(own,j,vector(expected,j),toed[j])
})

test('a foot lift hands the source matrices to the clothing preview',t=>{
  const set=character(),{body,model}=set
  const source=posed(set,[['calf_l',-.15],['foot_l',.1]])
  const saved={raf:globalThis.requestAnimationFrame,media:globalThis.matchMedia}
  let next,surface
  globalThis.requestAnimationFrame=fn=>{next=fn;return 1}
  globalThis.matchMedia=()=>({matches:true})
  t.after(()=>{globalThis.requestAnimationFrame=saved.raf;globalThis.matchMedia=saved.media})
  footLift({body,s:{digits:{},look:{}},stage:{model:source,update(){}},clothing:{previewSurface:s=>surface=s},
    motion:{},crop:'feet',refresh(){},error(e){throw e}}).toggle('left')
  next(performance.now()+16)
  const frame=surface.frame
  assert.equal(frame.posed,source)
  assert.equal(frame.skinMatrices,null)
  assert.ok(vector(frame.joints,body.jointNames.indexOf('foot_l')).distanceTo(vector(source.joints,body.jointNames.indexOf('foot_l')))>.02)
  follows(set,frame)
})

// Two triangles sharing one mesh edge across a UV seam, in metres.
const metres=[0,1,0, .1,1,0, 0,1.1,0, .1,1,0, .1,1.1,.05, 0,1.1,0]
const geometry=(extra={})=>({version:3,parts:[{region:'cloth',positions:metres.map(v=>v*1000),indices:[0,1,2,3,4,5]}],
  skin:record(['a'],[0,1,0],Array(6).fill([[0,1]]),{meshVertex:base64(Uint32Array.from([0,1,2,1,4,2])),
    hidden:{count:10,bits:base64(Uint8Array.from([5,1]))},...extra})})
function single(){
  const body={jointNames:['a'],triangles:Uint32Array.from([0,1,2])}
  const rest=Float32Array.from([-.1,0,0, .1,0,0, 0,1.7,0])
  const frame={positions:rest,restPositions:rest,joints:Float32Array.from([0,1,0]),rotations:identity(1),
    restRotations:identity(1),skinMatrices:null,stature:169}
  return {body,rest,frame}
}
const stored=positions=>{
  for(let i=0;i<metres.length;i++)assert.ok(Math.abs(positions[i]-metres[i])<tolerance,i+' '+positions[i])
}

test('the layer follows the joints, ignores pins and survives save and reload',()=>{
  const {body,rest,frame}=single()
  const item=createGarment('projectGarment',{geometry:geometry()})
  const layer=createTailored(body,item,{identity:()=>frame})
  layer.update(frame,item,0)
  stored(layer.positions)
  const attributes=layer.group.children[0].geometry.attributes,normal=attributes.normal.array
  assert.deepEqual(normal.slice(3,6),normal.slice(9,12))
  assert.equal(layer.pin(0),false)
  assert.deepEqual(layer.pinIndices(),[])
  const lifted={...frame,positions:rest.map(v=>v+.001),joints:Float32Array.from([0,1.2,0])}
  layer.previewSurface({delta:rest,scale:1,frame:lifted})
  assert.ok(Math.abs(attributes.position.array[1]-1.2)<tolerance)
  const shown=attributes.normal.array
  assert.deepEqual(shown.slice(3,6),shown.slice(9,12))
  // Without a wearer a body drag leaves the preview to the committed pose.
  layer.previewSurface({delta:rest,scale:1})
  assert.ok(Math.abs(attributes.position.array[1]-1.2)<tolerance)
  layer.update(frame,item,0)
  assert.ok(Math.abs(attributes.position.array[1]-1)<tolerance)
  layer.update(lifted,item,0)
  assert.ok(Math.abs(layer.positions[1]-1.2)<tolerance)

  const wardrobe=createWardrobe()
  addGarment(wardrobe,'projectGarment',{geometry:geometry()})
  const packed=JSON.stringify(packWardrobe(wardrobe))
  const reloaded=normalizeWardrobe(JSON.parse(packed))
  assert.deepEqual(reloaded.items[0].geometry,item.geometry)
  assert.equal(JSON.stringify(packWardrobe(reloaded)),packed)
})

test('joints or rotations which move alone, in the same arrays, move the garment',()=>{
  const {body,frame}=single()
  const item=createGarment('projectGarment',{geometry:geometry()})
  const layer=createTailored(body,item,{identity:()=>frame})
  layer.update(frame,item,0)
  frame.joints[1]=1.2
  layer.update(frame,item,0)
  assert.ok(Math.abs(layer.positions[1]-1.2)<tolerance,String(layer.positions[1]))
  // A quarter turn about the vertical brings the X axis to -Z.
  new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI/2).toArray(frame.rotations)
  layer.update(frame,item,0)
  close(layer.positions,1,new Vector3(0,1.2,-.1),'turned')
  layer.dispose()
})

test('the garment updates when only corrective scale or the source pose changes',()=>{
  const {body,frame}=single()
  const item=createGarment('projectGarment',{geometry:geometry()})
  const layer=createTailored(body,item,{identity:()=>frame})
  const check=x=>{
    layer.update(frame,item,0)
    close(layer.positions,1,new Vector3(x,1,0),'scaled')
  }
  frame.skinMatrices=Float64Array.from([1,0,0,0, 0,1,0,0, 0,0,1,0])
  check(.1)
  frame.skinMatrices[0]=1.2
  check(.12)
  frame.posed={skinMatrices:frame.skinMatrices,rotations:frame.rotations.slice()}
  frame.skinMatrices=null
  frame.posed.skinMatrices[0]=1.4
  check(.14)
  new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI).toArray(frame.posed.rotations)
  check(-.14)
  delete frame.posed
  check(.1)
  layer.dispose()
})

test('damaged and oversized records are refused',()=>{
  const read=g=>readProjectGeometry('projectGarment',g)
  const change=skin=>({...geometry(),skin:{...geometry().skin,...skin}})
  assert.ok(read(geometry()).skin)
  for(const skin of [{version:2},{joints:[]},{joints:['a','a']},{joints:Array.from({length:1025},(_,i)=>'j'+i)},
    {bindJoints:[0,1]},{bindJoints:[0,9,0]},{influences:0},{influences:13},{indices:'AAAA'},
    {indices:'!'.repeat(16)},{indices:'A'.repeat(4e6)},{indices:base64(Uint16Array.from([0,0,0,0,0,7]))},
    {weights:base64(new Uint16Array(6))},{meshVertex:'AAAA'},{meshVertex:base64(Uint32Array.from([0,1,2,3,4,6]))},
    {hidden:{count:3e5,bits:''}},{hidden:{count:17,bits:'AAA='}}])
    assert.throws(()=>read(change(skin)),undefined,JSON.stringify(skin).slice(0,60))
  const normals=new Float32Array([1,0,0, 0,1,0, 0,0,1])
  seamNormals(readSkin(record(['a'],[0,0,0],Array(3).fill([[0,1]])),3),normals)
  assert.deepEqual(Array.from(normals),[1,0,0,0,1,0,0,0,1])
})

test('version 3 is one garment part with a skin, and version 1 is stored as before',()=>{
  const whole=geometry(),read=g=>readProjectGeometry('projectGarment',g)
  assert.throws(()=>read({...whole,version:1}),/version 3/)
  assert.throws(()=>read({...whole,version:2}),/Version 2/)
  assert.throws(()=>read({version:2,parts:whole.parts}),/Version 2/)
  assert.throws(()=>read({version:3,parts:whole.parts}),/version 1 project geometry/)
  assert.throws(()=>read({...whole,parts:[whole.parts[0],{...whole.parts[0],region:'two'}]}),/one projectGarment part/)
  for(const type of ['projectShoes','projectProp'])
    assert.throws(()=>readProjectGeometry(type,whole),/one projectGarment part/,type)
  const part={region:'piece',positions:[0,0,0,1,0,0,0,1,0],indices:[0,1,2]}
  assert.equal(JSON.stringify(read({version:1,parts:[part]})),
    '{"version":1,"parts":[{"region":"piece","positions":[0,0,0,1,0,0,0,1,0],"indices":[0,1,2]}]}')
  assert.deepEqual(Object.keys(read(whole)),['version','parts','skin'])
})

test('clones from duplicate, undo and redo are decoded again',()=>{
  const {body,frame}=single()
  const wardrobe=createWardrobe()
  addGarment(wardrobe,'projectGarment',{geometry:geometry()})
  const undo=structuredClone(wardrobe),redo=structuredClone(undo)
  duplicateGarment(wardrobe)
  for(const item of [...wardrobe.items,undo.items[0],redo.items[0]]){
    const layer=createTailored(body,item,{identity:()=>frame})
    layer.update(frame,item,0)
    stored(layer.positions)
    const normal=layer.group.children[0].geometry.attributes.normal.array
    assert.deepEqual(normal.slice(3,6),normal.slice(9,12))
  }
  // A damaged clone is refused before it is used.
  const broken=structuredClone(geometry().skin)
  broken.indices='AAAA'
  assert.throws(()=>ownSkin(body,broken,6),/indices/)
})

test('a clip toe relax keeps the source matrices through a Dynamics step',()=>{
  const {body,model}=toes()
  body.jointNames.push('foot_l','foot_r')
  Object.assign(body,{anchor:model.positions.slice(),triangles:Uint32Array.from(body.triangles),parents:[],regions:{}})
  model.joints=Float32Array.from([...model.joints,.02,.06,0,-.02,.06,0])
  model.restJoints=model.joints.slice()
  model.rest={}
  const digits={left:{relax:{enabled:true,curl:[4,16,24,28,14],tip:45}},right:{}}
  const air={...model,positions:model.positions.map((v,i)=>i%3===1?v+.01:v),
    joints:model.joints.map((v,i)=>i%3===1?v+.01:v),skinMatrices:new Float64Array(12*body.jointNames.length)}
  for(let i=1;i<model.positions.length;i+=3)model.positions[i]-=.057
  for(let i=1;i<model.joints.length;i+=3)model.joints[i]-=.057
  const relaxed=airToes(body,model,digits)(air)
  assert.equal(relaxed.skinMatrices,null)
  assert.equal(relaxed.posed,air)
  // Dynamics needs whole legs, so it takes the same hand-over on that character.
  const set=character(),source=posed(set,[['head',.3]])
  const handed={...source,skinMatrices:null,posed:source,airToes:true}
  assert.equal(createDynamics(set.body,set.model).step(handed,{self:false,softness:0}).posed,source)
})

test('playback gives seam vertices one normal, including a deferred mesh',()=>{
  const item=createGarment('projectGarment',{geometry:geometry()})
  const body={anchor:Float32Array.of(0,0,0,1,0,0,0,1,0),triangles:Uint32Array.of(0,1,2)}
  const blank=new Float32Array(0),index=Uint32Array.of(0,1,2,3,4,5)
  const layouts=[{meshes:[{id:item.id,count:6,index,attributes:{},regions:['cloth'],
    groups:[{start:0,count:6,materialIndex:0}]}]}]
  const sample={id:0,positions:[body.anchor,blank,blank,blank,blank,blank,Float32Array.from(metres)],
    strain:[null],joints:blank,rotations:blank,raw:blank,loads:[0,0]}
  const decode=previewDecoder(body,[sample],layouts,1,undefined,0,[item])
  const seam=n=>assert.deepEqual(n.slice(3,6),n.slice(9,12))
  seam(decode({index:0}).shading[0])
  // Without the skin record the seam stays split.
  const plain=previewDecoder(body,[sample],layouts,1)({index:0}).shading[0]
  assert.notDeepEqual(plain.slice(3,6),plain.slice(9,12))
  const head={anchor:blank,teeth:blank,eyeLeft:blank,eyeRight:blank,lashes:blank,raw:blank}
  const model={head,values:blank,positions:body.anchor,joints:blank,rotations:blank}
  const client={postMessage(request){this.onmessage({data:decode({...request,hidden:[item.id]})})},release(){}}
  const player=openPreview(body,model,[structuredClone(item)],client,{layouts,count:1,fps:1,length:1},
    decode({index:0,hidden:[item.id]}))
  seam(player.pose(0).preview.group.children[0].geometry.attributes.normal.array)
  player.dispose()
})
