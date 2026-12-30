import assert from 'node:assert/strict'
import test from 'node:test'
import {fittedOutfit} from '../../src/hair-studio/outfit.js'

const frame=()=>({rest:{},tapes:{waist:{cm:70,samples:[[0,0,0,1,0,0]]}},rotations:new Float32Array([0,1])})
const item=(id,visible=true)=>({id,type:id,visible,regions:{whole:{fit:{size:1},physical:{gravity:.9}}}})
function instance(tag){
  const geometry={attributes:{position:{array:tag}},index:{array:tag+'.indices'}}
  return {group:{visible:true,traverseVisible(fn){if(this.visible)fn({geometry,isMesh:true})}},cloth:{tag}}
}
function fixture(){
  const items=[item('sweater'),item('jacket',false),item('skirt')]
  const ctx={s:{wardrobe:{items}},motion:{active:false},saved:[{id:'local',cloth:[{id:'skirt',preview:'archive'}]}],saveId:'local',runtime:{root:{}}}
  const records=new Map(),events=[]
  function make(root,item,f,depth,getFrame){
    assert.equal(getFrame(),f)
    assert.equal(ctx.runtime.root,root)
    let preview
    return {...instance('detached '+item.id),rest:{
      apply(value){preview=value;events.push(value)},
      snapshot(){return {preview,key:'fitted-'+item.id,pose:f.rotations.slice()}}
    },
      update(current,i,dt,overlay,cloth){
        assert.equal(current,f);assert.equal(item,i);assert.equal(dt,0)
        assert.equal(cloth.length,depth)
        events.push(item.id)
        if(i.fail)throw Error('fit cancelled')
      },
      dispose(){events.push('disposed '+item.id)}}
  }
  return {items,ctx,records,events,...fittedOutfit(ctx,records,make)}
}
const order=layers=>layers.map(s=>s.positions)

test('an invisible outfit uses the same fitted layers and ignores display and finish changes',()=>{
  const t=fixture(),f=frame()
  for(const item of t.items)t.records.set(item.id,{instance:instance(item.id)})
  t.remember(f)
  for(const {instance} of t.records.values())instance.group.visible=false
  t.items[0].regions.whole.color='#222222'
  const before=t.read(f)
  assert.deepEqual(order(before),['skirt','sweater'])
  t.remember({...f,preview:{}})
  assert.equal(t.read(f),before)
  assert.deepEqual(t.events,[])
  t.items[0].regions.whole.fit.size++
  assert.deepEqual(order(t.read(f)),['detached skirt','detached sweater'])
  assert.deepEqual(t.events,['archive','skirt','sweater','disposed skirt','disposed sweater'])
  assert(t.records.get('sweater').instance.group.visible===false)
})

test('cold hidden fit uses current drapes, invalidates on pose and replacement, and disposes on errors',()=>{
  const t=fixture(),f=frame()
  t.records.set('skirt',{instance:{rest:{snapshot:()=>({preview:'current'})}}})
  const initial=t.read(f)
  assert.deepEqual(order(initial),['detached skirt','detached sweater'])
  assert.equal(t.read(f),initial)
  assert.deepEqual(t.events,['current','skirt','sweater','disposed skirt','disposed sweater'])
  f.rotations[1]=.99
  const posed=t.read(f)
  assert.notEqual(posed,initial)
  assert.notEqual(t.read(frame()),posed)
  t.clear()
  t.items[0].fail=true
  assert.throws(()=>t.read(f),/cancelled/)
  assert.deepEqual(t.events.slice(-2),['disposed skirt','disposed sweater'])
  t.items.forEach(i=>i.visible=false)
  assert.deepEqual(t.read(f),[])
})

test('live outfit animation never becomes the authored hair fit',()=>{
  const t=fixture(),f=frame()
  for(const item of t.items)t.records.set(item.id,{instance:instance(item.id)})
  t.remember(f)
  t.ctx.motion.active=true
  t.remember({...f,hairPlayback:true})
  assert.deepEqual(order(t.read(f)),['detached skirt','detached sweater'])
})

test('live Dynamic validates automatic fits against the authored pose without changing the garment',()=>{
  const t=fixture(),f=frame()
  const live={pose:Float32Array.of(1,0),key:'warm',preview:{key:'warm',rotations:f.rotations.slice()}}
  t.records.set('sweater',{instance:{rest:{snapshot:()=>live}}})
  assert.equal(t.snapshots(f)[0].pose,live.pose)
  t.ctx.motion.dynamic=true
  const saved=t.snapshots(f)[0]
  assert.deepEqual(saved.pose,f.rotations)
  assert.equal(saved.preview,live.preview)
  f.rotations[1]=.3
  assert.equal(saved.pose[1],1)
  assert.deepEqual(t.snapshots(f)[0].pose,f.rotations)
  assert.equal(live.pose[1],0)
  assert.deepEqual(t.events,[])
})

test('translating the root with unchanged rotations moves the hidden outfit',()=>{
  const t=fixture(),f={...frame(),joints:new Float32Array([0,.8,0])}
  const before=t.read(f)
  f.joints[0]+=.15
  assert.notEqual(t.read(f),before)
})

test('a hidden project keeps unmounted auto-fits on save and rechecks them against the active pose',()=>{
  const t=fixture(),f=frame()
  t.ctx.s.look={clothing:false}
  t.items.push(item('beanie'))
  const first=t.snapshots(f).find(r=>r.id==='skirt')
  assert.ok(!t.events.includes('beanie'))
  assert.equal(first.preview,'archive')
  assert.equal(first.key,'fitted-skirt')
  assert.equal(t.snapshots(f).find(r=>r.id==='skirt'),first)
  f.rotations[0]=.5
  const posed=t.snapshots(f).find(r=>r.id==='skirt')
  assert.equal(posed.pose[0],.5)
  assert.equal(first.pose[0],0)
  t.items[2].visible=false
  assert.deepEqual(t.snapshots(f),[])
})
