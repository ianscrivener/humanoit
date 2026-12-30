import {test} from 'node:test'
import assert from 'node:assert/strict'
import {register,meshSpan,maskSpan,section} from '../../src/app/auto-align/geometry.js'
import {solve} from '../../src/app/auto-align/solve.js'
import {bodyControls,poseControls} from '../../src/app/auto-align/controls.js'
import {validateReference} from '../../src/app/reference-data.js'

const near=(x,y)=>assert.ok(Math.abs(x-y)<1e-6,x+' vs '+y)
test('registers the face about centre and body about bottom, including signed roll',()=>{
  for(const face of [false,true]){
    const t=face?.21:0,c=Math.cos(t),s=Math.sin(t)
    const rows=[[-.2,.32],[.25,.21],[.02,-.43]].map(([x,y])=>({
      photo:{x,y},model:{x:.1+2*(x*c-y*s),y:.7+2*(x*s+y*c)},weight:1
    }))
    const {placement,transform}=register(rows,face)
    validateReference({...placement,name:'test',flip:true})
    near(placement.height,2);near(placement.x,.1);near(placement.y,face?.7:-.3)
    near(placement.rotation??0,-t*180/Math.PI)
    for(const {photo,model} of rows){
      near(transform(photo).x,model.x);near(transform(photo).y,model.y)
    }
  }
  assert.throws(()=>register([{photo:{x:1,y:0},model:{x:1,y:1},weight:1}],false))
})
test('cuts only the connected silhouette and rejects a clipped photo edge',()=>{
  const line=section({x:0,y:1},{x:0,y:-1},.5)
  const xy=[-.2,-.5,.2,-.5,.2,.5,-.2,.5,.4,-.5,.6,-.5,.6,.5,.4,.5]
  const span=meshSpan(line,xy,[0,1,2,0,2,3,4,5,6,4,6,7])
  near(span.width,.4)
  near(maskSpan(line,x=>Math.abs(x)<.2001),.400625)
  assert.equal(maskSpan(line,x=>x<-.1?null:Math.abs(x)<.2),undefined)
})
test('the fit recovers coupled slider responses, respects limits and rejects unsafe steps',async()=>{
  const controls={params:[{lo:-25,hi:25},{lo:-25,hi:25}],change:x=>x,iterations:5,quantum:.1,probe:2,penalty:.0001}
  const evaluate=([x,y])=>({residual:[x+y-20,x-y-10]})
  const go=()=>solve(controls,evaluate,()=>{})
  const a=await go()
  assert(a.end<a.start/1000);near(a.state[0],15);near(a.state[1],5)
  controls.params[0].hi=8
  assert.equal((await go()).state[0],8)
  controls.valid=()=>false
  assert.equal((await go()).changed,0)
})
test('keeps pins, excludes height and hidden limbs, and respects mirror edits',()=>{
  const controls=[{id:0,measure:'height'},{id:1,measure:'chest'},{id:4,measure:'waist'},
    {id:6,measure:'legLength'},{id:7,measure:'hips'}]
  const ctx={body:{controls:controls.map(c=>({...c,metric:true,pinnable:true})),jointNames:[]},
    bounds:Array.from({length:10},()=>({min:30,max:220})),fitIdentity:()=>({joints:[]}),poseMirror:true}
  const state={engine:'epic',targets:{4:63},angles:{upperarm_r:[2,0,0]}}
  const views=[{marks:[{key:13}],spans:[{region:'torso0.18'},{region:'torso0.5'}]}]
  const body=bodyControls(ctx,state,{values:[170,92,0,0,63,0,79,99]},views)
  assert.deepEqual(body.params.map(p=>p.id),[1])
  assert.equal(body.change([1]).targets[4],63)
  const pose=poseControls(ctx,state,views)
  assert.deepEqual(pose.change([1,0,0]).angles,{upperarm_l:[1,0,0],upperarm_r:[3,0,0]})
  assert.equal(state.angles.upperarm_r[0],2)
})

test('a released pin must improve on the pinned shape in the same T stance and camera',async()=>{
  const {fitBody}=await import('../../src/app/auto-align/fit-body.js')
  const {bodyCandidate}=await import('../../src/wizard/body.js')
  const ctx={body:{engine:'epic',controls:[{id:21,measure:'shoulders',metric:true,pinnable:true}],jointNames:[]},bounds:{21:{min:31,max:49}},
    fitIdentity(_,s){
      assert.equal(s.pose,'t')
      return {values:{21:s.targets[21]??36}}
    }}
  let calibrations=0
  const view={angle:'Front',marks:[{key:11},{key:12}],spans:[],sample(){},calibrate(){calibrations++},
    measure:m=>({residual:[m.values[21]-44]}),score:m=>1-Math.abs(m.values[21]-44)/100}
  for(const width of [44,33]){
    const state={pose:'t',targets:{21:width},engine:'epic',angles:{}}
    const {pinnedState}=bodyCandidate(state,true)
    const fit=await fitBody(ctx,state,[view],['body'],()=>{},pinnedState)
    if(width===44){
      assert.deepEqual(fit.results,[])
      assert.equal(fit.state.targets[21],44)
    }else{
      assert.ok(fit.results[0].changed)
      assert.ok(fit.state.targets[21]>36)
    }
  }
  assert.equal(calibrations,2)
})
