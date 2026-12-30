import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bodyControls,poseControls} from '../../src/app/auto-align/controls.js'
import {estimated,pinned,forgetEstimate} from '../../src/app/fit-targets.js'
import {profileControls} from '../../src/app/auto-align/fit-profile.js'
import {edgeSamples,probeEdges} from '../../src/app/auto-align/outline.js'
import {profileField} from '../../src/survey/profile.js'
import {normalizeProject,bundle,readProject} from '../../src/app/storage.js'
import {applyParts} from '../../src/app/preset-parts.js'
import {project} from '../../src/app/models.js'
import {improvesOutline} from '../../src/app/auto-align/silhouette.js'
import {drawingBoard,drawingReferences} from '../../src/app/reference-data.js'

test('reference fitting follows the sheet and explicit choice independently of the viewport fill',()=>{
  const state=project('asian')
  state.look.renderStyle='anime'
  assert.equal(drawingReferences(state),false)
  state.look.renderStyle='realistic'
  state.attachments={referenceSide:{camera:{animeFit:true}}}
  assert.equal(drawingReferences(state),true)
  state.look.drawingFit=false
  assert.equal(drawingReferences(state),false)
  delete state.attachments
  for(const value of [true,false]){
    state.look.drawingFit=value
    assert.equal(normalizeProject(state).look.drawingFit,value)
  }
})

test('only an editable body reference board uses drawing scopes',()=>{
  const s=project('asian')
  s.look.drawingFit=true
  assert.equal(drawingBoard(s,false,false),true)
  assert.equal(drawingBoard(s,true,false),false)
  assert.equal(drawingBoard(s,false,true),false)
  assert.equal(drawingBoard({...s,engine:'momentum'},false,false),false)
  assert.equal(drawingBoard({...s,rig:{version:1,mode:'joints'}},false,false),false)
  s.look.drawingFit=false
  assert.equal(drawingBoard(s,false,false),false)
})

test('out-of-range measurement can return toward its bounds without jumping and survives refit',async()=>{
  const ctx={body:{controls:[{id:17,measure:'upperArms',metric:true,pinnable:true}]},bounds:{17:{min:23,max:44}}}
  const views=[{marks:[],spans:[{region:'arm00.42'}]}]
  const get=s=>bodyControls(ctx,s,{values:{17:19}},views)
  const s=project('asian')
  const fit=get(s)
  assert.equal(fit.params[0].lo,0)
  const next=fit.change([1])
  assert.ok(next.targets[17]>19&&next.targets[17]<20)
  assert.equal(estimated(next,17),true)
  assert.deepEqual(s.targets,{})
  const saved=await readProject(await bundle(next))
  assert.equal(get(saved).params.length,1)
  assert.equal(pinned(saved,17),false)
  forgetEstimate(saved,17)
  assert.equal(get(saved).params.length,0)
  assert.equal(pinned(saved,17),true)
  assert.equal(pinned(normalizeProject({...next,targets:{17:32}}),17),true)
})

test('regional adjustment keeps asymmetry and respects the nearer side limit',()=>{
  const state={custom:true,detail:{glutes:{left:{lift:17},right:{lift:2},physics:false}}}
  const edge={region:'Seat',view:{angle:'Side'},gap:10}
  const fit=profileControls(state,[edge],edge)
  const delta=fit.params.map(p=>p.path==='glutes.lift'?p.hi:0)
  assert.deepEqual(fit.change(delta).detail.glutes,{left:{lift:18},right:{lift:3},physics:false})
  assert.equal(fit.edits(delta)[0].limit,true)
  assert.equal(state.detail.glutes.left.lift,17)
  const front={...edge,view:{angle:'Front'}}
  assert.deepEqual(profileControls(state,[front],front).params.map(p=>p.path),['glutes.width'])
})

test('a projected edge distinguishes missing samples and signed gaps, including vertical lift',()=>{
  const view={pointFor:m=>(_,i)=>m.positions[i]}
  const axis={x:0,y:0,nx:1,ny:0}
  const span={left:{d:-.15},right:{d:.15,a:0,b:1,t:.5}}
  const pair=edgeSamples([{view,axis,span,hi:.16}])
  assert.equal(pair[0].gap,null)
  assert.ok(Math.abs(pair[1].gap+10)<.0001)
  const edge=probeEdges([pair[1]],{positions:[{x:.14,y:0},{x:.16,y:.02}]})
  assert.ok(Math.abs(edge[0]-.14)<1e-6)
  assert.equal(improvesOutline([.9,.9,.9],[.91,.897,.91]),false)
})

test('sagittal chain preserves authored offsets and combines with mirrored leg edits',()=>{
  const ctx={poseMirror:true,body:{jointNames:[]},fitIdentity:()=>({joints:[]})}
  const state={engine:'epic',angles:{thigh_l:[0,0,1],thigh_r:[0,0,2]}}
  const view={angle:'Side',marks:[11,23,25].map(key=>({key}))}
  const fit=poseControls(ctx,state,[view])
  const result=fit.change([3,0,0,0,1])
  assert.equal(result.angles.pelvis[2],3)
  assert.equal(result.angles.thigh_l[2],-1)
  assert.equal(result.angles.thigh_r[2],0)
  assert.equal(state.angles.thigh_l[2],1)
  assert.equal(poseControls(ctx,state,[{...view,angle:'Front'}]).params.length,3)
})

test('profile offsets follow anatomy, respect limits and separate surface from joint edits',()=>{
  const data={jointNames:['thigh_l','calf_l','neck_01']}
  const rest={joints:[0,.95,0,0,.5,0,0,1.5,0]}
  const field=profileField(data,rest,{waistDepth:100,thighDepth:-12,seatBlend:7,shoulderDepth:4})
  assert.ok(Math.abs(field(1049,0,0,.1,1,true)-22)<.02)
  assert.ok(Math.abs(field(752,0,0,.1,.75,true)+12)<.02)
  assert.equal(field(1350,0,1,.35,1.35,true),4)
  const rear=joint=>field(815,-100,0,.1,.8,joint)
  assert.ok(Math.abs(rear(true)-rear(false)-7)<.01)
  assert.equal(profileField(data,rest,{}),undefined)
})

test('body replacement carries its own auto targets and head replacement leaves them alone',()=>{
  const a=project(),b=project()
  a.targets={17:31}
  b.targets={17:31}
  b.fitTargets={17:31}
  assert.ok(estimated(applyParts(a,b,'body'),17))
  assert.ok(pinned(applyParts(b,a,'body'),17))
  assert.ok(estimated(applyParts(b,a,'head'),17))
})
