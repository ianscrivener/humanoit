import {createHash} from 'node:crypto'
import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {bundle} from '../../src/app/storage.js'
import {project} from '../../src/app/models.js'
import {templates} from '../../src/clothing/wardrobe.js'
import {bodyPacket,packetFromProject,readWearer,restore} from '../../scripts/fit/room-packet.mjs'
import {render,scene} from '../../scripts/fit/room-render.mjs'

const tapes={waist:{cm:70,samples:[[0,1,2,.25,.25,.5]]}}
const packet=bodyPacket({jointNames:['head'],triangles:[0,1,2]},{
  positions:[-.5,0,0,.5,0,0,0,1,0],joints:[0,.5,0],rotations:[0,0,0,1],stature:169,tapes})
const part={region:'trim',positions:[-150,0,40,150,0,40,0,125,40],indices:[0,1,2]}
const item={type:'projectProp',id:'pin',geometry:{version:1,anchor:'head',parts:[part]}}
const file={version:1,items:[item,{...item,id:'second'}]}

test('archive loading strips pose without touching original',async()=>{
  const s=project('neutral')
  s.pose='stride'
  const bytes=await bundle(s)
  const state=await readWearer(bytes)
  assert.equal(state.s.pose,'a')
  assert.equal(s.pose,'stride')
  assert.deepEqual(state.assets,{})
})

test('packet contains body sections and transforms in mm and detects changes',()=>{
  assert.equal(packet.dimensions.waistY,500)
  assert.deepEqual(packet.joints[0].xyz,[0,500,0])
  assert.deepEqual(packet.sections.find(row=>row.y===500).segments,[250,0,-250,0])
  assert.equal(restore(JSON.parse(JSON.stringify(packet))).ref.joints[1],.5)
  assert.throws(()=>restore({...packet,positions:[]}),/changed/)
})

test('subset, depth and repeatable camera',()=>{
  const {meshes,pieces}=scene(packet,[file],['pin'])
  assert.equal(pieces.length,1)
  assert.equal(pieces[0].bounds.min[1],500)
  assert.throws(()=>scene(packet,[file],['absent']),/Missing/)
  const view=(m,a)=>render(m,[0,500,0],1100,a,128)
  assert.deepEqual(view(meshes,0),view(meshes,0))
  assert.notDeepEqual(view(meshes,0),view(meshes.slice(0,1),0))
  assert.deepEqual(view(meshes,180),view(meshes.slice(0,1),180))
})

test('project garment uses absolute fitting coordinates',{skip:!templates.projectGarment},()=>{
  const garment={type:'projectGarment',id:'panel',baseCoverage:'both',geometry:{version:1,parts:[part]}}
  const {pieces}=scene(packet,[{version:1,items:[garment]}])
  assert.equal(pieces[0].bounds.min[1],0)
  assert.ok(Math.abs(pieces[0].bounds.max[0]-150)<.01)
})

test('CLI writes private views once and rejects repository output',t=>{
  const dir=mkdtempSync(join(tmpdir(),'room-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const input=join(dir,'body.json'),clothes=join(dir,'piece.json'),out=join(dir,'views')
  writeFileSync(input,JSON.stringify(packet))
  writeFileSync(clothes,JSON.stringify(file))
  const run=target=>spawnSync(process.execPath,['scripts/fit/room.mjs','render',input,target,clothes,
    '--ids=pin','--angles=0','--view=0,500,0,500'],{encoding:'utf8'})
  const result=run(out)
  assert.equal(result.status,0,result.stderr)
  assert.equal(JSON.parse(readFileSync(join(out,'inspection.json'))).body,packet.id)
  assert.equal(readFileSync(join(out,'0.png')).toString('ascii',1,4),'PNG')
  assert.match(run(out).stderr,/new output/)
  assert.match(run('scripts/fit').stderr,/outside/)
})

test('packetFromProject accepts installed and embedded athletic sources and rejects a missing source',async()=>{
  const s=project('neutral')
  s.detail.muscleDefinition=35
  const archive=await bundle(s)
  const root={
    jointNames:['upperarm_l','hand_l'],triangles:[0,1,2],
    enableReference(){},enableHead(){return {}},
    evaluate(targets,pose,{detail}){
      assert.equal(pose,'a')
      assert.equal(detail.muscleDefinition,35)
      return {positions:[-.5,0,0,.5,0,0,0,1,detail.muscleDefinition/1000],
        joints:[.2,.8,0,.6,.8,0],rotations:[0,0,0,1,0,0,0,1],stature:169,tapes}
    }
  }
  const create=athletic=>packetFromProject(archive,async()=>({root,library:{},athletic}))
  await assert.rejects(create(null),/Athletic body source/)
  const installed=await create(new Uint8Array([1]))
  assert.equal(installed.positions.at(-1),35)
  root.definitionField=new Float32Array([1])
  assert.deepEqual(await create(null),installed)
})

test('reject malformed frames before slicing or serializing and on restore even with a valid hash',()=>{
  const body={jointNames:['head'],triangles:[0,1,2]}
  const ref={positions:[0,0,0,1,0,0,0,1,0],joints:[0,1,0],rotations:[0,0,0,1],stature:169,tapes}
  assert.throws(()=>bodyPacket(body,{...ref,joints:[0,NaN,0]}),/joint/)
  assert.throws(()=>bodyPacket(body,{...ref,rotations:[0,0,Infinity,1]}),/joint/)
  assert.throws(()=>bodyPacket(body,{...ref,stature:Infinity}),/dimensions/)
  assert.throws(()=>bodyPacket({...body,triangles:[0,1,3]},ref),/indices/)
  function changed(edit){
    const data=structuredClone(packet)
    delete data.id
    edit(data)
    const json=JSON.stringify(data)
    return ()=>restore({...JSON.parse(json),id:createHash('sha256').update(json).digest('hex')})
  }
  assert.throws(changed(p=>p.joints[0].xyz[1]=NaN),/joint/)
  assert.throws(changed(p=>p.joints[0].xyzw.fill(0)),/joint/)
  assert.throws(changed(p=>p.dimensions.size[0]++),/dimensions/)
  assert.throws(changed(p=>p.dimensions.waistY=null),/dimensions/)
  for(const bad of [[0,1],[0,1,-1],[0,1,.5],[0,1,3]])
    assert.throws(changed(p=>p.indices=bad),/indices/)
})
