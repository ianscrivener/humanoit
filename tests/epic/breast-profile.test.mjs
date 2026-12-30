import test from 'node:test'
import assert from 'node:assert/strict'
import {rig} from '../../scripts/qa/shape.mjs'
import {stateFor} from '../../src/app/runtime.js'
import {project,calculate} from '../../src/app/models.js'
import {contactDetector} from '../body/contact.mjs'

const b=await rig()
const contacts=contactDetector({
  anchor:b.anchor,indices:b.triangles,baseIndex:Uint32Array.from({length:b.vertexCount},(_,i)=>i)
})
const front=i=>Math.abs(b.anchor[i])<.17&&b.anchor[i+2]>.025&&b.anchor[i+1]>1.07&&b.anchor[i+1]<1.45

// Intersect the actual posed triangles every millimetre above and below
// each span landmark. Max depth can switch between vertices and rows.
function profile(p,center){
  const side=Math.sign(b.anchor[center]),t=b.triangles
  const origin=p[center+1]*1000-60
  const depth=new Float64Array(121).fill(-Infinity)
  for(let k=0;k<t.length;k+=3)for(let n=0;n<3;n++){
    const i=t[k+n]*3,j=t[k+(n+1)%3]*3
    if(side*b.anchor[i]<0||!front(i))continue
    const y0=p[i+1]*1000-origin,y1=p[j+1]*1000-origin
    for(let y=Math.max(0,Math.ceil(y0));y<y1&&y<depth.length;y++){
      const f=(y-y0)/(y1-y0)
      depth[y]=Math.max(depth[y],1000*(p[i+2]+f*(p[j+2]-p[i+2])))
    }
  }
  assert.ok(depth.every(Number.isFinite))
  return {peak:depth.indexOf(Math.max(...depth))-60,z:mm=>depth[60+mm]}
}

test('Petite keeps a rounded side profile from the unloaded sculpt through the settled size range',()=>{
  const s=stateFor('asian','epic')
  for(const pose of ['asianFitted','asianReference','a','study']){
    s.pose=pose
    for(const edit of [null,{},{size:30},{size:45},{size:30,roundness:60,lift:10}]){
      if(edit)s.detail.breasts={left:edit,right:edit,physics:{}}
      else delete s.detail.breasts
      const {positions:p}=calculate(b,s)
      const label=pose+' '+JSON.stringify(edit)
      for(const v of b.contours[2].vertex){
        const {peak,z}=profile(p,v*3)
        // On the fitted body the apex sits 12 mm below the span landmark.
        // Check roundness about that height, keeping the rib checks span-relative.
        const apex=-12
        assert.ok(Math.abs(peak-apex)<=10,label+' peak '+peak)
        assert.ok(z(apex)-z(apex-30)>3&&z(apex)-z(apex+30)>5,label+' flat or doubled apex')
        if(!edit||!edit.size){
          assert.ok(z(-30)-z(-45)<11,label+' abrupt lower edge')
          assert.ok(z(-60)-z(-45)<3,label+' rib shelf')
        }
      }
      const collisions=contacts(p).filter(pair=>pair.some(k=>front(3*b.triangles[3*k])))
      assert.equal(collisions.length,0,label)
    }
  }
})

test('The Petite correction leaves Creator, span and the unloaded skeleton intact',()=>{
  const s=project('asian')
  const corrected=calculate(b,s)
  const raw=calculate(b,{...s,custom:false})
  assert.deepEqual(corrected.creatorValues,raw.creatorValues)
  const other=calculate(b,{...s,preset:'neutral',sourceRaw:Array.from(corrected.raw)})
  assert.deepEqual(corrected.restJoints,other.restJoints)
  assert.equal(corrected.values[2],other.values[2])
  assert.ok(Math.abs(corrected.values[1]-other.values[1])<.01)
  for(const v of b.contours[2].vertex)
    assert.deepEqual(corrected.restPositions.slice(3*v,3*v+3),other.restPositions.slice(3*v,3*v+3))
})

test('Flat chest unfolds the Petite lower curve without changing the rest of the fit',()=>{
  const s=stateFor('asian','epic')
  s.targets[28]=2
  const settings=s.detail.breasts
  const shape=flatten=>{
    for(const side of ['left','right'])
      Object.assign(settings[side],{size:-30,projection:-12,flatten})
    return calculate(b,s)
  }
  const old=shape(0),small=shape(50),flat=shape(100)
  assert.deepEqual(flat.raw,old.raw)
  assert.deepEqual(flat.creatorValues,old.creatorValues)
  assert.deepEqual(flat.restJoints,old.restJoints)
  assert.ok(flat.values[1]<small.values[1]&&small.values[1]<old.values[1])
  for(const v of b.contours[2].vertex){
    const i=v*3+2
    assert.ok(old.restPositions[i]-small.restPositions[i]>.006)
    assert.ok(small.restPositions[i]-flat.restPositions[i]>.006)
  }
  for(let i=0;i<b.anchor.length;i+=3){
    if(Math.abs(b.anchor[i])<.21&&b.anchor[i+1]>1.13&&b.anchor[i+1]<1.39&&b.anchor[i+2]>.040)continue
    for(let k=i;k<i+3;k++)assert.equal(flat.restPositions[k],old.restPositions[k])
  }
  for(const pose of ['asianFitted','a','study','stride']){
    s.pose=pose
    for(const amount of [50,100]){
      const {positions}=shape(amount)
      const collisions=contacts(positions).filter(pair=>pair.some(k=>front(3*b.triangles[3*k])))
      assert.equal(collisions.length,0,pose+' '+amount)
    }
  }
})

test('Flat chest preserves existing underarm contacts in the relaxed pose',()=>{
  const s=stateFor('neutral','epic')
  s.pose='relaxed'
  const pairs=()=>contacts(calculate(b,s).positions).map(pair=>pair.join('/')).sort()
  const initial=pairs()
  s.detail.breasts={left:{flatten:100},right:{flatten:100}}
  assert.deepEqual(pairs(),initial)
})
