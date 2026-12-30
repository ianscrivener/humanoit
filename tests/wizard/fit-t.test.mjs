import test from 'node:test'
import assert from 'node:assert/strict'
import {meshT,refineT,tErrors,tGaps} from '../../src/app/auto-align/fit-t.js'
import {bodyDifference} from '../../src/wizard/body-outline.js'

// Synthetic cross sections. Move a ribcage forward with its depth constant
// and translate both arms without changing their span.
function fixture(){
  const body={jointNames:[],triangles:[],vertexCount:0,controls:[{id:'reach',measure:'upperArmLength'}]}
  const model=(_,state)=>{
    const p=[],t=[],{shoulderY=0,ribZ=0,arm=0}=state.detail.proportions
    function panel(a,b,y,z,v,w){
      const i=p.length/3
      for(const [h,d] of [[y,z],[v,w]])for(const x of [a,b])p.push(x,h,d)
      t.push(i,i+1,i+2,i+2,i+1,i+3)
    }
    const shift=ribZ/1000
    for(const z of [-.1,.1]){
      panel(-.15,.15,0,z,1.1,z)
      panel(-.15,.15,1.1,z,1.25,z+shift)
      panel(-.15,.15,1.25,z+shift,1.8,z+shift)
    }
    const y=1.43+shoulderY/1000,x=.8+.005*arm
    panel(-x,x,y-.035,.02,y+.035,.02)
    const positions=new Float32Array(p)
    body.vertexCount=p.length/3
    body.triangles=t
    return {positions,restPositions:positions}
  }
  const s={pose:'t',angles:{head:[0,0,4]},targets:{1:101},detail:{proportions:{}}}
  const target={...s,detail:{proportions:{ribZ:22,shoulderY:-36,arm:7}}}
  const ref=meshT(body,model(false,target))
  return {ctx:{body,fitIdentity:model},s,target,ref}
}

test('T fit recovers arm height, reach and chest shift without changing target pins or head',async()=>{
  const {ctx,s,ref}=fixture(),before=structuredClone(s)
  const base=meshT(ctx.body,ctx.fitIdentity(false,s))
  assert.equal(bodyDifference(ref.Front,base.Front,'front').block,true)
  assert.match(bodyDifference(ref.Side,base.Side,'side').text,/back/)
  const result=await refineT(ctx,{state:s,results:[]},s,ref,()=>{})
  const info=result.results[0]
  assert.ok(info.after[0]<1&&info.after[2]<1)
  for(const [id,expected] of [['ribZ',22],['shoulderY',-36],['arm',7]])
    assert.ok(Math.abs(result.state.detail.proportions[id]-expected)<1)
  assert.deepEqual(s,before)
  assert.deepEqual(result.state.angles.head,s.angles.head)
  assert.equal(result.state.targets,s.targets)
})

test('large differences converge over passes while a pinned measurement holds its own contour',async()=>{
  const {ctx,s}=fixture(),proportions={ribZ:38,shoulderY:-56,arm:20}
  const ref=meshT(ctx.body,ctx.fitIdentity(false,{...s,detail:{proportions}}))
  const far=await refineT(ctx,{state:s,results:[]},s,ref,()=>{},['body.0','body.28'])
  for(const [id,expected] of Object.entries(proportions))
    assert.ok(Math.abs(far.state.detail.proportions[id]-expected)<1.5,id)
  assert.equal(far.results.length,1)
  assert.ok(far.results[0].before[0]>far.results[0].after[0])
  assert.deepEqual(far.results[0].gaps,[])
  const held=await refineT(ctx,{state:s,results:[]},s,ref,()=>{},['body.reach'])
  assert.equal(held.state.detail.proportions.arm,undefined)
  assert.ok(held.state.detail.proportions.shoulderY<-40)
})

test('remaining gaps are signed in the review frame',()=>{
  const {ctx,s,ref}=fixture()
  const low=meshT(ctx.body,ctx.fitIdentity(false,{...s,detail:{proportions:{shoulderY:-66,arm:7,ribZ:22}}}))
  const gaps=tGaps(ref,low)
  assert.ok(gaps.length)
  assert.ok(gaps.every(([label,mm])=>/arm height/.test(label)&&Math.abs(mm+30)<2),JSON.stringify(gaps))
})

test('worse coarse fit cannot replace a matched candidate and ambiguous photos keep the landmark path',async()=>{
  const {ctx,s,target,ref}=fixture()
  const other={state:s,results:[{mode:'body',changed:4}]}
  const keep=await refineT(ctx,other,target,ref,()=>{})
  assert.equal(keep.state,target)
  assert.deepEqual(keep.results,[])
  assert.equal(await refineT(ctx,other,target,null,()=>{}),other)
  const partial=structuredClone(ref)
  partial.Front.arms[0].fill(null)
  assert.equal(await refineT(ctx,other,target,partial,()=>{}),other)
  const shifted=structuredClone(ref)
  shifted.Side.cuts=shifted.Side.cuts.map(c=>c.map(v=>v+.025))
  assert.ok(tErrors(shifted,ref).profile.every(mm=>Math.abs(mm)<.001))
})

test('cancel inside a T solve leaves the original state intact',async()=>{
  const {ctx,s,ref}=fixture(),before=structuredClone(s)
  await assert.rejects(refineT(ctx,{state:s,results:[]},s,ref,()=>{throw Error('cancelled')}),/cancelled/)
  assert.deepEqual(s,before)
})
