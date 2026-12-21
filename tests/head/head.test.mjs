// Native cross-checks use optional local reference files.
import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,readFileSync} from 'node:fs'
import {resolveAsset} from '../../services/epic-paths.mjs'
import {Vector3,Color} from 'three'
import {loadEpic} from '../../src/epic/index.js'
import {loadPoseSkin} from '../../src/posing/skin.js'
import {loadEpicPresets} from '../../src/presets/epic.js'
import {createPortrait} from '../../src/portrait/index.js'
import {readHead,HEAD,JOINTS,LIDS} from '../../src/head/archive.js'
import {evaluateChannels} from '../../src/head/rig.js'
import {featureMasks} from '../../src/portrait/complexion.js'
import {appearanceControls,studioLook} from '../../src/studio/fabric.js'

const read=s=>readFileSync(resolveAsset(s))
const poseSkin=await loadPoseSkin({bytes:read('public/posing/skin-v1.bin')})
const body=await loadEpic({poseSkin,bytes:read('public/epic/form-v1.bin')})
const bytes=read('public/head/model-v1.bin')
const progress=[]
const head=await body.enableHead({bytes,onProgress:x=>progress.push(x)})
const rest={positions:body.anchor}
const solve=(settings={})=>head.apply(rest,settings)
const base=solve()
const mm=(a,b,v)=>[0,1,2].map(i=>1000*(a.positions[3*v+i]-b.positions[3*v+i]))
const width=(m,id)=>head.measure(m).find(x=>x.id===id).value
function maxDistance(a,b){
  let d=0
  for(let i=0;i<a.length;i++)d=Math.max(d,Math.abs(a[i]-b[i]))
  return d
}
function fixture(name){
  const data=read('output/head/'+name)
  return new Float32Array(data.buffer,data.byteOffset,data.length/4)
}

test('neutral is bit-identical to the welded rest, cache is expression-safe',()=>{
  assert.equal(head,body.head)
  assert.equal(progress.at(-1),1)
  assert.ok(progress.every((x,i)=>!i||progress[i-1]<=x))
  assert.notEqual(base.positions,body.anchor)
  assert.deepEqual(base.positions,body.anchor)
  assert.equal(head.measure(base).length,14)
  assert.ok(head.measure(base).every(m=>m.unit==='mm'&&m.value>0&&m.value<300))
  assert.ok(width(base,'mouthWidth')>49&&width(base,'mouthWidth')<52)
  const a=solve({preset:'iris'})
  const b=solve({preset:'iris'})
  assert.equal(a.head,b.head)
  solve({preset:'kai',expression:'laugh'})
  assert.deepEqual(a.head.anchor,solve({preset:'iris'}).head.anchor)
  assert.deepEqual(body.anchor,base.positions)
  assert.deepEqual(a.positions.subarray(HEAD*3),base.positions.subarray(HEAD*3))
})

test('Studio offers only Neutral and preserves distinct shapes and markers for saved identities',()=>{
  assert.deepEqual(Object.keys(head.presets),['neutral'])
  assert.deepEqual(head.nativePresets,{})
  assert.ok(!head.hasIdentity('ue:Missing'))
  const kinds=new Set()
  for(const id of ['neutral','iris','lena','mira','noa','orion','kai','ari']){
    assert.ok(head.hasIdentity(id),id)
    const m=solve({preset:id})
    kinds.add(head.measure(m).map(item=>item.value.toFixed(3)).join('/'))
    for(const field of ['anchor','eyeLeft','eyeRight','teeth','lashes'])assert.ok(m.head[field].every(Number.isFinite),id)
    const points=head.markers({preset:id})
    assert.equal(new Set(points.map(p=>p.vertex)).size,points.length)
    assert.ok(points.length>=79&&points.length<=125)
  }
  assert.equal(kinds.size,8)
})

test('gizmo symmetry, local bounds and 37 semantic controls',()=>{
  assert.equal(head.gizmos.length,21)
  assert.equal(head.controls.length,37)
  assert.equal(new Set(head.controls.map(c=>c.id)).size,head.controls.length)
  for(const g of head.gizmos){
    assert.ok(g.limits.min.every(x=>x<=0)&&g.limits.max.every(x=>x>=0))
    assert.equal(head.gizmos.find(item=>item.id===g.mirror)?.mirror,g.id)
  }
  const transforms={eye_L:{translation:[3,1,0]}}
  const both=solve({transforms}),one=solve({transforms,symmetry:false})
  const id=4050
  const opposite=head.landmarks.find(x=>x.id===head.landmarks.find(y=>y.vertex===id).mirror).vertex
  assert.ok(mm(one,base,id)[0]>2.8)
  assert.ok(mm(both,base,opposite)[0]<-2.8)
  assert.equal(mm(one,base,opposite)[0],0)
  const huge={eye_L:{translation:[400,0,0]}}
  assert.ok(mm(solve({transforms:huge}),base,id)[0]<15)
  for(const c of head.controls){
    const m=solve({values:{[c.id]:100}})
    assert.ok(maxDistance(m.head.anchor,base.head.anchor)>.0001,c.id)
  }
  assert.ok(width(solve({values:{faceWidth:84,jawWidth:75}}),'jawWidth')>width(base,'jawWidth')+10)
})

test('sculpt attaches new symmetric markers, removes pairs and constrains neighbours',()=>{
  assert.equal(head.landmarks.length,79)
  assert.equal(head.markers({added:[9124]}).length,81)
  assert.equal(head.markers({added:[9124],symmetry:false}).length,80)
  assert.equal(head.markers({removed:['landmark_50']}).length,77)
  const edits={landmark_68:[0,2,5]}
  const free=solve({edits}),pinned=solve({edits,pins:['landmark_69']})
  assert.ok(mm(free,base,17088)[2]>1.8)
  assert.ok(mm(free,base,17148)[2]>.28)
  assert.ok(Math.abs(mm(pinned,base,17148)[2])<.01)
  const before=solve({preset:'mira'}),after=solve({preset:'mira',edits})
  assert.ok(mm(after,before,17088)[2]>1)
  assert.ok(Math.hypot(...mm(after,before,4050))<.03)
  assert.deepEqual(solve({edits,removed:['landmark_68']}).positions,base.positions)
})

test('global and regional blend preserve source templates and distinguish features',()=>{
  const preset='orion'
  const before=solve({preset}),full=solve({blend:{global:{preset,weight:1}}})
  for(const id of [17088,4050,2909])assert.ok(Math.hypot(...mm(before,full,id))<.002)
  const blend={nose:[{preset,weight:.62},{preset:'iris',weight:.17},{preset:'kai',weight:.13}]}
  const shape=solve({blend,blendMode:'features'}),pose=solve({blend,blendMode:'proportions'})
  assert.ok(maxDistance(shape.head.anchor,pose.head.anchor)>.0001)
  assert.ok(Math.hypot(...mm(shape,base,17088))>.2)
  assert.ok(Math.hypot(...mm(shape,base,4050))<.01)
  assert.deepEqual(before.positions,solve({preset}).positions)
})

test('expression controls open and close the correct anatomical regions',()=>{
  assert.equal(head.rawControls.length,251)
  const controls=head.expressions.map(c=>c.id)
  assert.equal(new Set(controls).size,controls.length)
  for(const id of ['browRaise','browInner','browOuter','browSpread','browDown','blink','blinkL','blinkR','widen','squint',
    'lidRelax','lidRaise','cheekRaise','lookX','lookY','wrinkle','nostril','smile','frown','purse','funnel','lipContact','stretch',
    'upperLip','lowerLip','puff','jawOpen','jawShift','jawFwd'])assert.ok(controls.includes(id),id)
  const smile=solve({expression:'smile'}),blink=solve({expression:'blink'})
  assert.ok(width(smile,'mouthWidth')>width(base,'mouthWidth')+8)
  assert.ok(mm(blink,base,4050)[1]<-8)
  assert.ok(mm(blink,base,7636)[1]>.4)
  for(const c of head.expressions){
    // Hold lip corners controls how far the seam opens with the jaw.
    // Compare to the same jaw pose so opening alone cannot pass the test.
    const pose=c.id==='lipContact'?{jawOpen:.2}:{}
    const ref=solve({expression:pose}),m=solve({expression:{...pose,[c.id]:1}})
    assert.ok(['anchor','eyeLeft','eyeRight','teeth'].some(k=>maxDistance(m.head[k],ref.head[k])>.00001),c.id)
  }
  const rawExpression=Object.fromEntries(head.rawControls.map((name,i)=>[name,smile.head.raw[i]]))
  assert.deepEqual(solve({rawExpression}).positions,smile.positions)
})

test('lash cards and the ten tooth modes plus eight variations are independent',()=>{
  const variants=new Set()
  for(const {id} of head.lashes){
    const m=solve({lashes:id})
    variants.add(maxDistance(m.head.lashes,base.head.lashes))
    assert.deepEqual(m.positions,base.positions)
  }
  assert.equal(variants.size,7)
  for(const c of head.teethControls.slice(0,10)){
    const m=solve({teeth:{[c.id]:.9}})
    assert.ok(maxDistance(m.head.teeth,base.head.teeth)>.0003,c.id)
    assert.deepEqual(m.positions,base.positions)
  }
  const teeth=new Set(Array.from({length:8},(_,index)=>maxDistance(solve({teeth:{variant:index+1,variation:1}}).head.teeth,base.head.teeth)))
  assert.equal(teeth.size,8)
})

test('native neutral export and a re-import preserve all five visible meshes and 870 joints',()=>{
  const options={preset:'kai',teeth:{spacing:.45},lashes:'ShortThin'}
  const snapshot=head.neutral(options)
  assert.equal(snapshot.skinOffsets.length,LIDS+2144+1)
  assert.equal(snapshot.skinIds.length,snapshot.skinWeights.length)
  assert.equal(snapshot.skinOffsets.at(-1),snapshot.skinIds.length)
  assert.equal(snapshot.parents.length,JOINTS)
  assert.equal(snapshot.bindLocal.length,JOINTS*9)
  assert.deepEqual(snapshot.head,head.neutral({...options,expression:'laugh'}).head)
  const id=head.registerNeutral('dna:test-fixture',snapshot)
  assert.ok(head.hasIdentity(id))
  const rt=head.neutral({preset:id})
  for(const k of ['joints','head','teeth','eyeLeft','eyeRight','eyelashes'])assert.deepEqual(rt[k],snapshot[k],k)
  const edited=head.neutral({preset:id,values:{eyeSpace:60}})
  assert.ok(maxDistance(edited.head,rt.head)>.1)
  assert.throws(()=>head.registerNeutral('mira',snapshot),/dna:/)
  assert.throws(()=>head.registerNeutral('dna:invalid',{...snapshot,head:[0,1,2]}),/Invalid neutral/)
})

test('head archive does not embed stock face geometry',async()=>{
  const data=await readHead({bytes:read('public/head/model-v1.bin')})
  assert.deepEqual(data.library,{})
  assert.equal(data.libraryValues,undefined)
  assert.equal(data.libraryDeltas,undefined)
})

test('12 OpenRigLogic poses agree on every expression joint channel',{skip:!existsSync(resolveAsset('output/head/expected.bin'))},async()=>{
  const db=await readHead({bytes})
  const expected=fixture('expected.bin')
  assert.equal(expected.length,12*(263+JOINTS*9))
  for(let i=0;i<expected.length;i+=263+JOINTS*9){
    const y=evaluateChannels(db,expected.subarray(i,i+263))
    assert.ok(maxDistance(y,expected.subarray(i+263,i+263+JOINTS*9))<.00006)
  }
})

test('native relief matches the independent sparse quad evaluation',{skip:!existsSync(resolveAsset('output/head/expected-relief.bin'))},()=>{
  const expected=fixture('expected-relief.bin')
  assert.equal(head.reliefCount,153)
  let offset=0
  for(const hfVariant of [1,25,48,117,153]){
    const p=head.neutral({hfVariant}).modelVertices
    let sum2=0
    for(let i=0;i<HEAD*3;i++){
      const err=10*(p[JOINTS*3+i]-expected[offset++])
      sum2+=err*err
    }
    assert.ok(Math.sqrt(sum2/HEAD)<.003,'surface '+hfVariant)
  }
  assert.equal(offset,expected.length)
})

test('regional relief respects untouched patches and precision pins',()=>{
  const plain={preset:'mira'}
  const surface={...plain,hfVariant:48}
  const previous=solve(plain)
  assert.deepEqual(solve({...surface,hfStrength:0}).positions,previous.positions)
  const active=solve(surface)
  assert.ok(maxDistance(active.head.anchor,previous.head.anchor)>.0005)
  const noseOff=solve({...surface,hfRegions:{nose:0}})
  assert.ok(Math.hypot(...mm(noseOff,previous,17088))<.001)
  const precision={version:1,points:{17088:[0,0,3,25],17148:[0,0,0,25]}}
  const handle=solve({...surface,precision})
  assert.ok(Math.abs(mm(handle,active,17088)[2]-3)<.001)
  assert.ok(Math.hypot(...mm(handle,active,17148))<.001)
})

test('opaque skin masks are finite and preserve the independent nail mask',()=>{
  const fields=featureMasks(body)
  assert.equal(fields.length,body.anchor.length/3*4)
  assert.ok(fields.every(x=>Number.isFinite(x)&&x>=0&&x<=1))
  assert.ok(fields[2909*4]>.75)
  assert.ok(fields[2905*4+1]>.5)
  assert.ok(body.nailMask.some(x=>x>.9))
  assert.ok(body.nailMask.every((x,i)=>x===fields[4*i+3]))
  for(const c of appearanceControls)assert.equal(studioLook[c.id],c.default)
})

test('Studio heads keep the eyes, mouth and groom attached during head posing',async()=>{
  await body.enableReference()
  const library=await loadEpicPresets(body)
  assert.deepEqual(library.entries,[])
  const portrait=createPortrait(body)
  const look={...studioLook,mode:'studio',frame:-.73,hair:'bun',skin:new Color(studioLook.skin),hairColor:new Color(studioLook.hairColor)}
  const a=new Vector3(),b=a.clone()
  const points=[9124,3988,7712,3987,7820,4053,8751,3914,7603,3913,7600,3912,2909,2966,2878,2924,2970]
  let error=0
  try{
    for(const id of ['mira','kai','orion','noa']){
      const file=body
      for(const pose of ['a','relaxed','contrapposto']){
        const m=file.evaluate({},pose,{head:{preset:id,expression:pose==='a'?'neutral':'smile'}})
        assert.ok(m.head)
        portrait.update(m,look)
        for(const v of points){
          a.fromArray(m.head.anchor,v*3).applyMatrix4(portrait.group.matrix)
          b.fromArray(m.positions,v*3)
          error=Math.max(error,1000*a.distanceTo(b))
        }
      }
    }
    assert.ok(error<.75,'mm of landmark drift '+error)
  }finally{portrait.dispose()}
})
