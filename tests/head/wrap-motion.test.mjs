import test from 'node:test'
import assert from 'node:assert/strict'
import {Box3,Vector3} from 'three'
import {poseFromFit} from '../../src/head/index.js'
import {data,head,rest} from '../../scripts/precision/measure.mjs'
import {HEAD} from '../../src/head/archive.js'
import {aimTurn,encodeWrap} from '../../src/head/wrap.js'

const base={preset:'neutral',values:{}},{anchor}=data
const mm=i=>[1000*anchor[3*i],1000*anchor[3*i+1]-1600,1000*anchor[3*i+2]]
// A smooth, asymmetric patch on one cheek. No displacement at the lids.
function cheek(mmOut=1.5){
  const d=new Float64Array(3*HEAD)
  for(let i=0;i<HEAD;i++){
    const [x,y,z]=mm(i)
    if(y< -10&&z>60)d[3*i+2]=mmOut*Math.exp(-((x-31)**2+(y+26)**2+(z-100)**2)/140)
  }
  return encodeWrap(d)
}

test('a zero field and a cheek correction leave both eyelids unchanged through blinks',()=>{
  const empty=cheek(0),patch=cheek()
  for(const expression of [{blinkL:.5},{blinkR:1},{blink:1}]){
    const plain=head.apply(rest,{...base,expression}).head
    assert.deepEqual(head.apply(rest,{...base,expression,wrap:empty}).head.anchor,plain.anchor)
    const baked=head.apply(rest,{...base,expression,wrap:patch}).head
    for(const id of ['eyeLeft','eyeRight','lashes'])assert.deepEqual(baked[id],plain[id])
    let worst=0
    for(let i=0;i<HEAD;i++){
      const [x,y,z]=mm(i)
      if(Math.abs(Math.abs(x)-32)<18&&y>0&&y<17&&z>95)
        for(let k=3*i;k<3*i+3;k++)worst=Math.max(worst,Math.abs(baked.anchor[k]-plain.anchor[k]))
    }
    // Shared pivots can move an adjacent patch by a fraction of a
    // micrometre. Even the largest change stays below one storage step.
    assert.ok(worst*1000<.001,'eyelid displacement '+worst*1000+' mm')
  }
})

test('a wrap moves the skin alone, and removing it restores the head exactly',()=>{
  const before=head.neutral(base),after=head.neutral({...base,wrap:cheek()}),again=head.neutral(base)
  assert.notDeepEqual(after.head,before.head)
  for(const key of ['teeth','eyeLeft','eyeRight'])assert.deepEqual(after[key],before[key],key)
  for(const key of ['head','teeth','eyeLeft','eyeRight','joints'])assert.deepEqual(again[key],before[key],key)
  assert.deepEqual(head.neutral({...base,wrap:encodeWrap(new Float64Array(3*HEAD))}).head,before.head)
})

test('a one-sided patch stays asymmetric even with mirrored slider editing enabled',()=>{
  const h={...base,symmetry:true}
  const plain=head.apply(rest,h).head.anchor
  const baked=head.apply(rest,{...h,wrap:cheek()}).head.anchor
  let changed=0
  for(let i=0;i<HEAD;i++)for(let j=i*3;j<i*3+3;j++){
    if(anchor[i*3]<0)assert.equal(baked[j],plain[j])
    else changed=Math.max(changed,Math.abs(baked[j]-plain[j]))
  }
  assert.ok(changed>.0001)
})

test('sliders and precision points still act on a wrapped head',()=>{
  const wrap=cheek(),edits=[{values:{noseWidth:40}},{precision:{version:1,strength:1,points:{17088:[0,0,3,12]}}}]
  for(const edit of edits){
    const plain=head.neutral({...base,...edit}).head,start=head.neutral(base).head
    const on=head.neutral({...base,...edit,wrap}).head,from=head.neutral({...base,wrap}).head
    let most=0,off=0
    for(let i=0;i<3*HEAD;i++){most=Math.max(most,Math.abs(plain[i]-start[i]));off=Math.max(off,Math.abs(on[i]-from[i]-plain[i]+start[i]))}
    assert.ok(most>1e-3)
    // Four differences of single-precision centimetres near 150.
    assert.ok(off<6.2e-5,'the edit differs by '+off)
  }
})

// How far each globe is from the plain one turned by its aim, in mm. Edges
// between points say so without naming a centre. Then how far its middle went.
function turned(aim,expression={}){
  const pose=wrap=>head.apply(rest,{...base,wrap,expression}).head,none=new Float64Array(3*HEAD)
  const a=pose(encodeWrap(none)),b=pose(encodeWrap(none,aim))
  assert.deepEqual(b.anchor,a.anchor)
  return ['eyeLeft','eyeRight'].map((key,k)=>{
    const m=aimTurn(aim[k?'right':'left'],k?-1:1),n=a[key].length/3,at=(p,i)=>new Vector3(p[3*i],p[3*i+1],p[3*i+2]).multiplyScalar(1000)
    let off=0
    for(let i=1;i<n;i++)off=Math.max(off,at(a[key],i).sub(at(a[key],0)).applyMatrix3(m).distanceTo(at(b[key],i).sub(at(b[key],0))))
    const middle=p=>{const box=new Box3();for(let i=0;i<n;i++)box.expandByPoint(at(p,i));return box.getCenter(new Vector3())}
    return {off,moved:middle(a[key]).distanceTo(middle(b[key]))}
  })
}
test('an aim turns each globe rigidly about its own centre and leaves the skin alone',()=>{
  for(const eye of turned({left:[6,2],right:[4,0]})){
    assert.ok(eye.off<.01,'off by '+eye.off)
    assert.ok(eye.moved<.2,'moved by '+eye.moved)
  }
  // Glances still work on top. Two turns in another order differ a little.
  for(const lookX of [.75,-.75])for(const eye of turned({left:[6,2],right:[4,0]},{lookX}))
    assert.ok(eye.off<.4&&eye.moved<.3,JSON.stringify({lookX,...eye}))
})

test('worker and editor reuse one bake through expression changes with no extra field or decoder',t=>{
  const settings={...base,wrap:cheek(.678),values:{noseWidth:9}}
  const plain=head.previewState(base)
  const decoder=t.mock.method(globalThis,'atob')
  const count=()=>decoder.mock.calls.filter(call=>call.arguments[0]===settings.wrap.offsets).length
  const fit=head.previewState(settings)
  assert.equal(count(),1)
  assert.equal(plain.base.byteLength+plain.rest.byteLength,fit.base.byteLength+fit.rest.byteLength)
  assert.equal(fit.lids.open===fit.base,plain.lids.open===plain.base)
  assert.equal(fit.lids.travel,undefined)
  const snapshot=structuredClone(fit),tables=head.motionTables()
  // Playback can reconstruct the frames with no source offsets at all.
  const pose=poseFromFit(tables,anchor,base,snapshot)
  for(const expression of [{},{blinkL:.5},{blinkR:1},{smile:.4},{jawOpen:.25},{blink:1},{}]){
    const shown=head.apply(rest,{...settings,expression}).head
    const p=pose(shown.raw)
    assert.deepEqual(p.subarray(0,3*HEAD),shown.anchor)
  }
  assert.equal(count(),1)
  assert.deepEqual(snapshot.base,fit.base)
  assert.deepEqual(snapshot.rest,fit.rest)
})

test('replacing, undoing, then redoing a field keeps the accepted snapshot and its rig intact',()=>{
  const approved=Object.freeze({...base,wrap:Object.freeze(cheek(.76))})
  const draft=structuredClone(approved),keep=head.apply(rest,approved).head.anchor.slice()
  const bind=head.binding(approved),old=bind.head.slice()
  const next=cheek(-.54)
  draft.wrap.offsets=next.offsets
  const changed=head.apply(rest,draft).head.anchor.slice()
  assert.notDeepEqual(changed,keep)
  assert.deepEqual(head.apply(rest,structuredClone(approved)).head.anchor,keep)
  assert.deepEqual(head.apply(rest,draft).head.anchor,changed)
  assert.deepEqual(bind.head,old)
  assert.deepEqual(head.neutral(approved).head,old)
  assert.deepEqual(approved.wrap,cheek(.76))
})

test('face DNA exports the baked neutral once and restores editable offsets',async()=>{
  const {exportFaceDNA,importFaceDNA}=await import('../../src/dna/face.js')
  const b={engine:'epic',head,enableHead:async()=>head}
  const h={...base,wrap:cheek(1.07),expression:{smile:.25}}
  const bytes=await exportFaceDNA(b,{head:h})
  const copy=await importFaceDNA(b,new File([bytes],'Synthetic.dna'))
  assert.deepEqual(copy.head,h)
  assert.deepEqual(copy.meshes[0].positions,head.neutral(h).head)
  assert.deepEqual(await exportFaceDNA(b,{head:copy.head}),bytes)
})

test('Creator face patch archives bake the correction once without an extra layer on reopen',async()=>{
  const h={...base,wrap:cheek(.875)}
  const saved=await head.archiveFace(h)
  const original=head.neutral(h).modelVertices
  const preset=await head.openFaceState('dna:'+'c'.repeat(64),saved)
  const reopened=head.neutral({preset,detailScale:saved.factor}).modelVertices
  let worst=0
  for(let i=0;i<original.length;i++)worst=Math.max(worst,Math.abs(original[i]-reopened[i])*10)
  assert.ok(worst<.001,'archive error '+worst+' mm')
})
