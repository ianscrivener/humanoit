import test from 'node:test'
import assert from 'node:assert/strict'
import {Group,Bone} from 'three'
import {validateRig,rigSignature} from '../../src/rig/schema.js'
import {fitPoseMix,mixChannels} from '../../src/rig/pose-mix-fit.js'
import {bindPoseMix} from '../../src/rig/pose-mix.js'

const mix={jawOpen:.85,eyeBlinkRight:.4,mouthSmileLeft:.75,browInnerUp:.9}
const entries=Object.keys(mix).map(name=>({name,channels:{[name]:1}}))
const vec=(a=0,b=0,c=0,d=0)=>[.002*a*a,.003*b*c+.001*a*c*d,.004*c,.001*d,.002*d,0,0,0,0,0]
test('independent nonlinear axes, paired and simultaneous joint actions preserve sparse rigs',async()=>{
  const root=new Group(),bone=new Bone(),other=new Bone()
  root.add(bone,other)
  bone.name='corner'
  other.position.set(1,2,3)
  const solve=weights=>Float64Array.from([...vec(...entries.map(({name})=>weights[name]||0)),...vec(1,2,3,4)])
  root.userData.ultrahuman={poseMix:await fitPoseMix(mix,['corner','absent'],solve)}
  const pose=bindPoseMix(root)
  assert.deepEqual(pose.missing,['absent'])
  const close=(a,b)=>assert.ok(Math.abs(a-b)<.000001,a+' vs '+b)
  for(const w of [.125,.5,.75,1,.25,0]){
    const values=Object.fromEntries(entries.map(({name})=>[name,mix[name]*w]))
    pose(values)
    const [x,y,z]=solve(values)
    close(x,bone.position.x);close(y,bone.position.y);close(z,bone.position.z)
    close(bone.quaternion.length(),1)
  }
  pose({eyeBlinkRight:.3,mouthSmileLeft:.7})
  close(bone.position.y,.003*.3*.7)
  const last=bone.position.clone()
  pose(null)
  assert.ok(last.equals(bone.position))
  pose({})
  assert.equal(bone.position.length(),0)
  assert.deepEqual(other.position.toArray(),[1,2,3])
})

test('joint-only mixer round trips independently of the original neutral signature',async()=>{
  const project={engine:'epic',head:{},attachments:{},rig:{version:2,mode:'joints',options:{poseMix:mix,mixExport:true}}}
  project.rig.signature=await rigSignature(project)
  validateRig(project)
  assert.deepEqual(project.rig.options.poseMix,mix)
  assert.equal(project.rig.options.mixExport,true)
  assert.equal(project.rig.signature,await rigSignature(project))
  for(const bad of [{unknown:.5},{jawOpen:NaN},{jawOpen:-1},{jawOpen:1.1},[.5]]){
    const copy=structuredClone(project)
    copy.rig.options.poseMix=bad
    assert.throws(()=>validateRig(copy))
  }
  assert.deepEqual(mixChannels([{name:'a',channels:{pull:.8,eye:1}},{name:'b',channels:{pull:.6}}],{a:.75,b:1}),{pull:1,eye:.75})
})

test('reduced models retain their regular morphs while playing a nonlinear fitted mix',async()=>{
  const {sampleMixShapes}=await import('../../src/rig/pose-mix-fit.js')
  const head={rawControls:entries.map(x=>x.name),previewPose:()=>r=>Float32Array.of(...vec(...r).slice(0,3))}
  const initial=entries.map(({name},i)=>({name,delta:Float32Array.from(vec(...entries.map((_,j)=>+(i===j))).slice(0,3))}))
  const {shapes,model}=sampleMixShapes(head,{},entries,mix,initial)
  assert.equal(shapes.length,initial.length+8)
  assert.equal(initial.length,4)
  const group=new Group()
  group.userData.ultrahuman={poseMix:model}
  const part=new Group()
  part.morphTargetDictionary=Object.fromEntries(shapes.map(({name},i)=>[name,i]))
  part.morphTargetInfluences=shapes.map(()=>0)
  group.add(part)
  const pose=bindPoseMix(group)
  assert.deepEqual(pose.missing,[])
  for(const t of [0,.25,.5,.75,1]){
    const values=Object.fromEntries(Object.entries(mix).map(([name,w])=>[name,w*t]))
    pose(values)
    const expected=vec(...Object.values(values))
    for(let i=0;i<3;i++){
      const p=shapes.reduce((sum,row,k)=>sum+row.delta[i]*part.morphTargetInfluences[k],0)
      assert.ok(Math.abs(expected[i]-p)<1e-6)
    }
  }
  pose({jawOpen:.6})
  assert.equal(part.morphTargetInfluences[0],.6)
  assert.ok(part.morphTargetInfluences.slice(1).every(x=>x===0))
})
