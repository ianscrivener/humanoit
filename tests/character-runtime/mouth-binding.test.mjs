import test from 'node:test'
import assert from 'node:assert/strict'
import {bindMouth} from '../../scripts/character-runtime/mouth-binding.mjs'

// Synthetic rig under a non-identity centimetre-to-dental transform.
function fixture(){
  const jointNames=[],bindOrigin=[]
  function joint(name,x=0,y=0,z=0){
    jointNames.push('FACIAL_'+name)
    bindOrigin.push(x/2,y/2,z/2)
  }
  joint('C_Jaw')
  joint('C_FacialRoot')
  joint('C_TeethUpper',0,1)
  joint('C_TeethLower',0,-1)
  for(let n=1;n<=4;n++){
    joint('C_Tongue'+n,0,0,n)
    joint('L_TongueSide'+n,2,0,n)
    joint('R_TongueSide'+n,-2,0,n)
    if(n<4)joint('C_TongueUpper'+n,0,1,n)
    if(n===3)joint('C_TongueLower3',0,-1,n)
  }
  return {jointNames,bindOrigin,fit:[2,0,0,0, 0,2,0,150, 0,0,2,5]}
}

test('each section drives both flanks and pads while the lining tracks the jaw and palate',()=>{
  const head=fixture()
  const mesh={positions:[
    0,1.5,.05, 0,1.5,.09, .016,1.5,.08, -.016,1.5,.08, 0,1.51,.08, 0,1.49,.08,
    0,1.52,.04, 0,1.48,.04, 0,1.5,.04
  ],tongueCount:6}
  const rows=bindMouth(head,mesh)
  assert.deepEqual(rows,bindMouth(head,mesh))
  const names=rows.map(row=>Object.fromEntries(row.map(([id,w])=>[head.jointNames[id],w])))
  assert.deepEqual(names[0],{FACIAL_C_Jaw:1})
  assert.ok(names[1].FACIAL_C_Tongue4>.7)
  assert.ok(!('FACIAL_C_Jaw' in names[1]))
  for(let n=1;n<=4;n++){
    assert.ok(names[2]['FACIAL_L_TongueSide'+n]>0)
    assert.equal(names[2]['FACIAL_L_TongueSide'+n],names[3]['FACIAL_R_TongueSide'+n])
    assert.ok(!('FACIAL_R_TongueSide'+n in names[2]))
  }
  assert.ok(names[4].FACIAL_C_TongueUpper3>0)
  assert.ok(names[5].FACIAL_C_TongueLower3>0)
  assert.deepEqual(names[6],{FACIAL_C_FacialRoot:1})
  assert.deepEqual(names[7],{FACIAL_C_Jaw:1})
  assert.deepEqual(names[8],{FACIAL_C_FacialRoot:.5,FACIAL_C_Jaw:.5})
})

test('weights vary continuously along the tongue and cannot replace a rigid teeth pin',()=>{
  const head=fixture(),positions=[]
  for(let i=0;i<=500;i++)positions.push(.01,1.505,.05+i*.0001)
  positions.push(0,1.5,.04)
  const rows=bindMouth(head,{positions,tongueCount:501})
  let last
  for(const row of rows.slice(0,-1)){
    assert.ok(row.length>0&&row.length<=12)
    assert.equal(new Map(row).size,row.length)
    assert.ok(Math.abs(row.reduce((sum,[,w])=>sum+w,0)-1)<1e-12)
    for(const [i,[id,w]] of row.entries()){
      assert.doesNotMatch(head.jointNames[id],/Teeth/)
      assert.ok(w>0&&w<=(row[i-1]?.[1]??1))
    }
    const values=new Map(row)
    if(last)for(const id of head.jointNames.keys()){
      assert.ok(Math.abs((last.get(id)??0)-(values.get(id)??0))<.015)
    }
    last=values
  }
})

test('incomplete controls and invalid dental frames fail before writing weights',()=>{
  const mesh={positions:[0,1.5,.06,0,1.5,.04],tongueCount:1}
  const head=fixture()
  head.jointNames.pop()
  assert.throws(()=>bindMouth(head,mesh),/Missing oral control/)
  const reflected=fixture()
  reflected.fit[0]=-2
  assert.throws(()=>bindMouth(reflected,mesh),/control order/)
  assert.throws(()=>bindMouth(fixture(),{...mesh,tongueCount:0}),/Invalid mouth surface/)
  mesh.positions[0]=NaN
  assert.throws(()=>bindMouth(fixture(),mesh),/Invalid mouth surface/)
})
